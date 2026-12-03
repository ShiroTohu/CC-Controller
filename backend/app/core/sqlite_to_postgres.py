"""Copy a consistent SQLite snapshot to an empty PostgreSQL database, once."""

import logging
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from sqlalchemy import MetaData, URL, delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlmodel import SQLModel, create_engine

from app.core.database import initialize_schema

logger = logging.getLogger(__name__)


def import_sqlite(path: Path, target):
    with target.begin() as destination:
        destination.execute(text("SELECT pg_advisory_xact_lock(17371047)"))
        destination.execute(
            text("CREATE TABLE IF NOT EXISTS sqlite_import (id INTEGER PRIMARY KEY)")
        )
        if destination.execute(text("SELECT id FROM sqlite_import")).scalar():
            return
        tables = SQLModel.metadata.sorted_tables
        names = ", ".join(
            destination.dialect.identifier_preparer.format_table(t) for t in tables
        )
        destination.exec_driver_sql(f"LOCK TABLE {names} IN ACCESS EXCLUSIVE MODE")
        if any(destination.execute(select(table).limit(1)).first() for table in tables):
            raise RuntimeError(
                "Cannot import legacy SQLite data into a populated PostgreSQL database"
            )

        logger.info("Importing legacy SQLite data into PostgreSQL")
        with TemporaryDirectory(prefix="cc-controller-sqlite-") as directory:
            snapshot = Path(directory, "database.db")
            with (
                closing(
                    sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
                ) as source,
                closing(sqlite3.connect(snapshot)) as copy,
            ):
                source.backup(copy)
            source_engine = create_engine(URL.create("sqlite", database=str(snapshot)))
            try:
                initialize_schema(source_engine)
                count = copy_tables(source_engine, destination, tables)
            finally:
                source_engine.dispose()
        destination.execute(text("INSERT INTO sqlite_import (id) VALUES (1)"))
    logger.info("Imported %d rows from legacy SQLite into PostgreSQL", count)


def copy_tables(source_engine, destination, tables):
    metadata = MetaData()
    metadata.reflect(bind=source_engine)
    unknown = metadata.tables.keys() - {table.name for table in tables}
    if unknown:
        raise RuntimeError(
            "SQLite contains unmapped tables: " + ", ".join(sorted(unknown))
        )
    total = 0
    with source_engine.begin() as source:
        for table in tables:
            if table.name == "terrain_revision":
                # Revisions are derived from the imported map and start cold.
                continue
            original = metadata.tables[table.name]
            unknown_columns = set(original.c.keys()) - set(table.c.keys())
            if unknown_columns:
                raise RuntimeError(
                    f"SQLite has unmapped columns in {table.name}: {sorted(unknown_columns)}"
                )
            removed = discard_cascaded_rows(source, metadata, table)
            if removed:
                logger.info(
                    "Omitting %d orphaned cascade rows in %s from the import",
                    removed,
                    table.name,
                )
            count = 0
            with source.execute(select(original)) as result:
                for batch in result.mappings().partitions(1000):
                    try:
                        destination.execute(
                            table.insert(), [dict(row) for row in batch]
                        )
                    except IntegrityError as error:
                        diagnosis = getattr(error.orig, "diag", None)
                        constraint = getattr(diagnosis, "constraint_name", None)
                        detail = f" (constraint {constraint})" if constraint else ""
                        raise RuntimeError(
                            f"PostgreSQL rejected legacy rows in {table.name}{detail}; import rolled back"
                        ) from None
                    count += len(batch)
            copied = destination.execute(
                select(func.count()).select_from(table)
            ).scalar_one()
            if copied != count:
                raise RuntimeError(
                    f"Row count did not match for {table.name}: {count} != {copied}"
                )
            total += count
            if count and table.autoincrement_column is not None:
                reset_sequence(destination, table)
    return total


def discard_cascaded_rows(source, metadata, table):
    """Apply ON DELETE CASCADE where legacy SQLite did not enforce foreign keys."""
    child = metadata.tables[table.name]
    removed = 0
    for constraint in table.foreign_key_constraints:
        if constraint.ondelete != "CASCADE":
            continue
        parent = metadata.tables[constraint.referred_table.name].alias()
        referenced = [
            (child.c[key.parent.name], parent.c[key.column.name])
            for key in constraint.elements
        ]
        exists = (
            select(1)
            .select_from(parent)
            .where(*(local == remote for local, remote in referenced))
            .correlate(child)
            .exists()
        )
        removed += source.execute(
            delete(child).where(
                ~exists, *(local.is_not(None) for local, _ in referenced)
            )
        ).rowcount
    return removed


def reset_sequence(destination, table):
    column = table.autoincrement_column
    name = destination.dialect.identifier_preparer.format_table(table)
    sequence = destination.execute(
        text("SELECT pg_get_serial_sequence(:name, :column)"),
        {"name": name, "column": column.name},
    ).scalar_one()
    maximum = destination.execute(select(func.max(column))).scalar_one()
    if sequence and maximum > 0:
        destination.execute(
            text("SELECT setval(CAST(:sequence AS regclass), :value)"),
            {"sequence": sequence, "value": maximum},
        )
