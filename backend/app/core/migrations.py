"""Non-destructive SQLite v1 -> ownership schema migration with a backup."""

import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4
from sqlalchemy import inspect, text
from sqlalchemy.schema import CreateTable


def migrate_block_state(engine):
    if "state" not in {column["name"] for column in inspect(engine).get_columns("block")}:
        column_type = "JSONB" if engine.dialect.name == "postgresql" else "JSON"
        with engine.begin() as connection:
            connection.execute(text(f"ALTER TABLE block ADD COLUMN state {column_type}"))


def migrate_manual_block_state(engine):
    columns = {column["name"] for column in inspect(engine).get_columns("block")}
    column_type = "JSONB" if engine.dialect.name == "postgresql" else "JSON"
    with engine.begin() as connection:
        if "manual_state" not in columns:
            connection.execute(text(f"ALTER TABLE block ADD COLUMN manual_state {column_type}"))
        if "state_revision" not in columns:
            connection.execute(text("ALTER TABLE block ADD COLUMN state_revision VARCHAR(32)"))
        # Generate a distinct incarnation for every pre-existing row, without
        # requiring a PostgreSQL extension or rewriting an existing revision.
        for batch in connection.execute(
            text("SELECT id FROM block WHERE state_revision IS NULL")
        ).partitions(1000):
            connection.execute(
                text("UPDATE block SET state_revision = :revision WHERE id = :id"),
                [{"id": row.id, "revision": uuid4().hex} for row in batch],
            )


def migrate_gps_layout(engine):
    inspector = inspect(engine)
    if not inspector.has_table("gpshost"):
        return
    columns = {column["name"] for column in inspector.get_columns("gpshost")}
    with engine.begin() as connection:
        if "rotation" not in columns:
            connection.execute(
                text(
                    "ALTER TABLE gpshost ADD COLUMN rotation INTEGER NOT NULL DEFAULT 0"
                )
            )
        if "setup_id" not in columns:
            connection.execute(text("ALTER TABLE gpshost ADD COLUMN setup_id VARCHAR"))
        if "revision" not in columns:
            connection.execute(
                text(
                    "ALTER TABLE gpshost ADD COLUMN revision INTEGER NOT NULL DEFAULT 0"
                )
            )
        if inspector.has_table("gpssetup") and "revision" not in {
            c["name"] for c in inspector.get_columns("gpssetup")
        }:
            connection.execute(
                text(
                    "ALTER TABLE gpssetup ADD COLUMN revision INTEGER NOT NULL DEFAULT 0"
                )
            )


def migrate_mine_protocol_identity(engine):
    """Old actions were sent without an arm phase and may have executed."""
    inspector = inspect(engine)
    job_columns = {column["name"] for column in inspector.get_columns("minejob")}
    action_columns = {column["name"] for column in inspector.get_columns("mineaction")}
    with engine.begin() as connection:
        if "protocol_id" not in job_columns:
            connection.execute(
                text("ALTER TABLE minejob ADD COLUMN protocol_id VARCHAR(32)")
            )
            ids = connection.execute(text("SELECT id FROM minejob")).scalars().all()
            for job_id in ids:
                connection.execute(
                    text("UPDATE minejob SET protocol_id = :token WHERE id = :job_id"),
                    {"token": uuid4().hex, "job_id": job_id},
                )
            connection.execute(
                text(
                    "CREATE UNIQUE INDEX ix_minejob_protocol_id ON minejob (protocol_id)"
                )
            )
        if "armed" not in action_columns:
            connection.execute(
                text(
                    "ALTER TABLE mineaction ADD COLUMN armed BOOLEAN NOT NULL DEFAULT FALSE"
                )
            )
            connection.execute(text("UPDATE mineaction SET armed = TRUE"))


def migrate_mine_job_kind(engine):
    """Keep existing plans and action history as Mine when introducing Quarry."""
    if "kind" not in {
        column["name"] for column in inspect(engine).get_columns("minejob")
    }:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "ALTER TABLE minejob ADD COLUMN kind VARCHAR(6) NOT NULL "
                    "DEFAULT 'mine' CHECK (kind IN ('mine', 'quarry'))"
                )
            )


def migrate_mine_job_access(engine):
    """Legacy jobs have no corridor approval."""
    if "access_json" not in {
        column["name"] for column in inspect(engine).get_columns("minejob")
    }:
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE minejob ADD COLUMN access_json TEXT"))


def migrate_exploration_jobs(engine):
    """Move legacy regions and their run links without rewriting planner state."""
    from sqlmodel import Session, select

    from app.models.computers import Computer
    from app.models.exploration import (
        ExplorationJob,
        ExplorationRegion,
        ExplorationScan,
        PathfindingAssignment,
    )
    from app.services.exploration_region import SCOPE_KEYS
    from app.services.pathfinding_jobs import legacy_job

    with engine.begin() as connection:
        if engine.dialect.name == "sqlite":
            connection.exec_driver_sql("BEGIN IMMEDIATE")
        else:
            connection.exec_driver_sql("LOCK TABLE explorationregion IN EXCLUSIVE MODE")
        job_columns = {
            column["name"] for column in inspect(connection).get_columns("pathfindingjob")
        }
        if "survey_mode" not in job_columns:
            connection.exec_driver_sql(
                "ALTER TABLE pathfindingjob ADD COLUMN survey_mode VARCHAR(7) NOT NULL DEFAULT 'exact'"
            )
        if "use_geo_scanner" not in job_columns:
            connection.exec_driver_sql(
                "ALTER TABLE pathfindingjob ADD COLUMN use_geo_scanner BOOLEAN NOT NULL DEFAULT TRUE"
            )
        if "completed" not in job_columns:
            connection.exec_driver_sql(
                "ALTER TABLE pathfindingjob ADD COLUMN completed BOOLEAN NOT NULL DEFAULT FALSE"
            )
        if "coverage" not in {
            column["name"] for column in inspect(connection).get_columns("explorationscan")
        }:
            coverage_type = ExplorationScan.__table__.c.coverage.type.compile(
                dialect=connection.dialect
            )
            connection.exec_driver_sql(
                f"ALTER TABLE explorationscan ADD COLUMN coverage {coverage_type}"
            )
        run_columns = {
            column["name"] for column in inspect(connection).get_columns("explorationjob")
        }
        if "started_at" not in run_columns:
            connection.exec_driver_sql(
                "ALTER TABLE explorationjob ADD COLUMN started_at FLOAT"
            )
        if "survey_exhausted" not in run_columns:
            connection.exec_driver_sql(
                "ALTER TABLE explorationjob ADD COLUMN survey_exhausted BOOLEAN NOT NULL DEFAULT FALSE"
            )
        if "pathfinding_job_id" not in run_columns:
            connection.exec_driver_sql(
                "ALTER TABLE explorationjob ADD COLUMN pathfinding_job_id INTEGER "
                "REFERENCES pathfindingjob(id) ON DELETE SET NULL"
            )
            connection.exec_driver_sql(
                "CREATE INDEX ix_explorationjob_pathfinding_job_id "
                "ON explorationjob (pathfinding_job_id)"
            )
        with Session(connection) as session:
            for region, computer in session.exec(
                select(ExplorationRegion, Computer).join(Computer)
            ).all():
                # Keep stale/out-of-scope rows intact rather than granting access
                # to geometry that belonged to another world or device owner.
                if computer.type != "turtle" or any(
                    getattr(region, key) != getattr(computer, key) for key in SCOPE_KEYS
                ):
                    continue
                if session.get(PathfindingAssignment, computer.id) is not None:
                    continue
                job = legacy_job(computer, region.region_json)
                session.add(job)
                session.flush()
                session.add(PathfindingAssignment(computer_id=computer.id, job_id=job.id))
                run = session.get(ExplorationJob, computer.id)
                if run is not None and all(
                    getattr(run, key) == getattr(computer, key) for key in SCOPE_KEYS
                ):
                    run.pathfinding_job_id = job.id
                    session.add(run)
                session.delete(region)
            session.flush()


def migrate_exploration_limits(engine):
    """Existing installations have no time or cube size limit by default."""
    with engine.begin() as connection:
        columns = {
            column["name"] for column in inspect(connection).get_columns("serverpolicy")
        }
        for name in ("exploration_run_minutes", "exploration_cube_cells"):
            if name not in columns:
                connection.exec_driver_sql(
                    f"ALTER TABLE serverpolicy ADD COLUMN {name} INTEGER NOT NULL DEFAULT 0"
                )


def migrate_terrain_quota_defaults(engine):
    """Convert the former default caps once; preserve caps chosen after upgrade."""
    with engine.begin() as connection:
        sqlite = engine.dialect.name == "sqlite"
        if sqlite:
            connection.exec_driver_sql("BEGIN IMMEDIATE")
        columns = {
            column["name"] for column in inspect(connection).get_columns("serverpolicy")
        }
        if "terrain_quota_defaults_migrated" not in columns:
            if_missing = "" if sqlite else " IF NOT EXISTS"
            connection.exec_driver_sql(
                f"ALTER TABLE serverpolicy ADD COLUMN{if_missing}"
                " terrain_quota_defaults_migrated BOOLEAN NOT NULL DEFAULT FALSE"
            )
        connection.exec_driver_sql(
            """
            UPDATE serverpolicy
            SET blocks_per_user = CASE blocks_per_user WHEN 1000000 THEN 0 ELSE blocks_per_user END,
                blocks_per_org = CASE blocks_per_org WHEN 5000000 THEN 0 ELSE blocks_per_org END,
                terrain_quota_defaults_migrated = TRUE
            WHERE NOT terrain_quota_defaults_migrated
            """
        )


def migrate_computer_fuel(engine):
    """Add last-reported fuel without rewriting existing accounts/maps/devices."""
    inspector = inspect(engine)
    if inspector.has_table("computer") and "fuel" not in {
        c["name"] for c in inspector.get_columns("computer")
    }:
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE computer ADD COLUMN fuel JSON"))


def migrate_explorer_fields(engine):
    """Preserve existing labels and make older saved jobs visible by default."""
    with engine.begin() as connection:
        sqlite = engine.dialect.name == "sqlite"
        if sqlite:
            connection.exec_driver_sql("BEGIN IMMEDIATE")
        inspector = inspect(connection)
        for table, column, declaration in (
            ("computer", "label_locked", "BOOLEAN NOT NULL DEFAULT FALSE"),
            ("minejob", "name", "VARCHAR(120)"),
            ("buildjob", "name", "VARCHAR(120)"),
            ("minejob", "deleted", "BOOLEAN NOT NULL DEFAULT FALSE"),
            ("buildjob", "deleted", "BOOLEAN NOT NULL DEFAULT FALSE"),
        ):
            if column not in {item["name"] for item in inspector.get_columns(table)}:
                if_missing = "" if sqlite else " IF NOT EXISTS"
                connection.exec_driver_sql(
                    f"ALTER TABLE {table} ADD COLUMN{if_missing} {column} {declaration}"
                )


def migrate_world_server(engine):
    inspector = inspect(engine)
    if inspector.has_table("world") and "server_address" not in {
        c["name"] for c in inspector.get_columns("world")
    }:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "ALTER TABLE world ADD COLUMN server_address VARCHAR(253) NOT NULL DEFAULT ''"
                )
            )


def migrate_world_tick_speed(engine):
    inspector = inspect(engine)
    if inspector.has_table("world") and "tick_speed" not in {
        column["name"] for column in inspector.get_columns("world")
    }:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "ALTER TABLE world ADD COLUMN tick_speed FLOAT NOT NULL DEFAULT 20"
                )
            )


def migrate_ownership(engine):
    inspector = inspect(engine)
    legacy = [
        name
        for name in ("computer", "block")
        if inspector.has_table(name)
        and "org_id" not in {column["name"] for column in inspector.get_columns(name)}
    ]
    if not legacy:
        return
    if engine.dialect.name != "sqlite":
        raise RuntimeError("Legacy ownership migration currently supports SQLite only")
    database = engine.url.database
    if database and database != ":memory:":
        path = Path(database)
        suffix = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup_path = Path(str(path) + f".pre-auth-{suffix}.bak")
        with (
            sqlite3.connect(str(path)) as source,
            sqlite3.connect(str(backup_path)) as backup,
        ):
            source.backup(backup)
        backup_path.chmod(0o600)
    from app.models.blocks import Block
    from app.models.computers import Computer

    with engine.begin() as connection:
        connection.exec_driver_sql("BEGIN IMMEDIATE")
        for model in (Computer, Block):
            table = model.__table__
            if table.name not in legacy:
                continue
            name, temporary = table.name, table.name + "_auth_new"
            ddl = str(CreateTable(table).compile(engine)).replace(
                f"CREATE TABLE {name}", f"CREATE TABLE {temporary}", 1
            )
            connection.execute(text(ddl))
            columns = [column["name"] for column in inspector.get_columns(name)]
            target = ", ".join(f'"{column}"' for column in columns)
            extra_target = ', "dimension"' + (
                ', "minecraft_id"' if name == "computer" else ""
            )
            extra_source = ", 'minecraft:overworld'" + (
                ', "id"' if name == "computer" else ""
            )
            if name == "block" and "state_revision" not in columns:
                # INSERT ... SELECT bypasses Python column defaults.
                extra_target += ', "state_revision"'
                extra_source += ", lower(hex(randomblob(16)))"
            connection.execute(
                text(
                    f'INSERT INTO "{temporary}" ({target}{extra_target}) SELECT {target}{extra_source} FROM "{name}"'
                )
            )
            connection.execute(text(f'DROP TABLE "{name}"'))
            connection.execute(text(f'ALTER TABLE "{temporary}" RENAME TO "{name}"'))
        for model in (Computer, Block):
            for index in model.__table__.indexes:
                index.create(connection, checkfirst=True)
