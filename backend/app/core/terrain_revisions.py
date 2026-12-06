"""Keep section revisions and all terrain writes in the same DB transaction."""

from sqlalchemy import inspect


KEY = "org_id, world_id, dimension, cx, cy, cz, owner_id"
UPSERT = f"ON CONFLICT ({KEY}) DO UPDATE SET revision = terrain_revision.revision + 1"


def coordinates(prefix):
    # Integer floor division also handles negative Minecraft coordinates.
    axes = [
        f"(CASE WHEN {prefix}.{axis} < 0 THEN {prefix}.{axis} - 15 ELSE {prefix}.{axis} END) / 16"
        for axis in ("x", "y", "z")
    ]
    return ", ".join(
        [
            f"{prefix}.org_id",
            f"{prefix}.world_id",
            f"{prefix}.dimension",
            *axes,
            f"{prefix}.owner_id",
        ]
    )


def initialize_terrain_revisions(engine):
    with engine.begin() as connection:
        if not any(
            index["name"] == "ix_block_terrain"
            for index in inspect(connection).get_indexes("block")
        ):
            connection.exec_driver_sql(
                "CREATE INDEX IF NOT EXISTS ix_block_terrain ON block (org_id, world_id, dimension, x, z, y)"
            )
        if engine.dialect.name == "postgresql":
            installed = connection.exec_driver_sql(
                """SELECT EXISTS (SELECT 1 FROM pg_trigger
                WHERE tgrelid = 'block'::regclass AND tgname = 'terrain_after_insert')"""
            ).scalar_one()
            configure_postgres(connection)
        elif engine.dialect.name == "sqlite":
            installed = connection.exec_driver_sql(
                """SELECT EXISTS (SELECT 1 FROM sqlite_master
                WHERE type = 'trigger' AND name = 'terrain_after_insert')"""
            ).scalar_one()
            configure_sqlite(connection)
        else:
            return
        if not installed:
            connection.exec_driver_sql(
                f"""INSERT INTO terrain_revision ({KEY}, revision)
                SELECT DISTINCT {coordinates("b")}, 1 FROM block b
                WHERE b.org_id IS NOT NULL AND b.world_id IS NOT NULL AND b.owner_id IS NOT NULL
                ON CONFLICT ({KEY}) DO NOTHING"""
            )


def configure_postgres(connection):
    # Transition tables collapse a multi-row insert/update to one revision bump
    # per affected section. Both sides of a relocated observation are included.
    sources = (
        ("insert", "NEW TABLE AS new_rows", "SELECT * FROM new_rows"),
        ("delete", "OLD TABLE AS old_rows", "SELECT * FROM old_rows"),
        (
            "update",
            "OLD TABLE AS old_rows NEW TABLE AS new_rows",
            """SELECT n.* FROM new_rows n JOIN old_rows o USING (id) WHERE n IS DISTINCT FROM o
               UNION ALL
               SELECT o.* FROM new_rows n JOIN old_rows o USING (id) WHERE n IS DISTINCT FROM o""",
        ),
    )
    for action, references, source in sources:
        name = f"terrain_after_{action}"
        connection.exec_driver_sql(
            f"""CREATE OR REPLACE FUNCTION {name}() RETURNS trigger AS $$
            BEGIN
                INSERT INTO terrain_revision ({KEY}, revision)
                SELECT DISTINCT {coordinates("b")}, 1 FROM ({source}) b
                WHERE b.org_id IS NOT NULL AND b.world_id IS NOT NULL AND b.owner_id IS NOT NULL
                ORDER BY 1, 2, 3, 4, 5, 6, 7 {UPSERT};
                RETURN NULL;
            END; $$ LANGUAGE plpgsql"""
        )
        connection.exec_driver_sql(
            f"""CREATE OR REPLACE TRIGGER {name} AFTER {action} ON block
            REFERENCING {references} FOR EACH STATEMENT EXECUTE FUNCTION {name}()"""
        )


def configure_sqlite(connection):
    def bump(row, extra=""):
        return f"""INSERT INTO terrain_revision ({KEY}, revision)
            SELECT {coordinates(row)}, 1
            WHERE {row}.org_id IS NOT NULL AND {row}.world_id IS NOT NULL
              AND {row}.owner_id IS NOT NULL {extra} {UPSERT};"""

    fields = ("org_id", "world_id", "dimension", "owner_id", "x", "y", "z")
    moved = " OR ".join(f"NEW.{field} IS NOT OLD.{field}" for field in fields)
    changed = (
        f"({moved}) OR NEW.name IS NOT OLD.name OR NEW.direction IS NOT OLD.direction "
        "OR NEW.state IS NOT OLD.state OR NEW.manual_state IS NOT OLD.manual_state "
        "OR NEW.state_revision IS NOT OLD.state_revision"
    )
    connection.exec_driver_sql("DROP TRIGGER IF EXISTS terrain_after_update")
    for action, when, body in (
        ("insert", "", bump("NEW")),
        ("delete", "", bump("OLD")),
        ("update", f"WHEN {changed}", bump("NEW") + bump("OLD", f"AND ({moved})")),
    ):
        connection.exec_driver_sql(
            f"""CREATE TRIGGER IF NOT EXISTS terrain_after_{action} AFTER {action} ON block
            {when} BEGIN {body} END"""
        )
