"""Non-destructive SQLite v1 -> ownership schema migration with a backup."""

import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from sqlalchemy import inspect, text
from sqlalchemy.schema import CreateTable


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


def migrate_computer_fuel(engine):
    """Add last-reported fuel without rewriting existing accounts/maps/devices."""
    inspector = inspect(engine)
    if inspector.has_table("computer") and "fuel" not in {
        c["name"] for c in inspector.get_columns("computer")
    }:
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE computer ADD COLUMN fuel JSON"))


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
