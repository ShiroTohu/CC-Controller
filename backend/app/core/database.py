"""Database configuration and session management."""

from typing import Annotated
from sqlalchemy import make_url
from sqlmodel import SQLModel, create_engine, Session
from fastapi import Depends

from app.core.config import get_settings

settings = get_settings()

# Create engine
database_url = make_url(settings.database_url)
if database_url.drivername in {"postgres", "postgresql"}:
    database_url = database_url.set(drivername="postgresql+psycopg")
engine = create_engine(
    database_url,
    connect_args=settings.database_connect_args,
    echo=settings.debug,
    pool_pre_ping=True,
)

# Engine override for testing
_engine_override = None


def get_engine():
    """Get database engine, with support for test overrides."""
    return _engine_override if _engine_override is not None else engine


def set_engine_override(test_engine):
    """Override the engine (for testing purposes)."""
    global _engine_override
    _engine_override = test_engine


def clear_engine_override():
    """Clear the engine override."""
    global _engine_override
    _engine_override = None


def create_db_and_tables():
    """Initialize the configured database, importing a Compose legacy volume once."""
    from app.core.terrain_revisions import initialize_terrain_revisions

    target = get_engine()
    initialize_schema(target)
    source = settings.legacy_sqlite_path
    if source and source.is_file() and target.dialect.name == "postgresql":
        from app.core.sqlite_to_postgres import import_sqlite

        import_sqlite(source, target)
    initialize_terrain_revisions(target)
    from app.services.mine_runtime import recover_mines

    recover_mines(target)
    from app.services.build_runtime import recover_builds

    recover_builds(target)


def initialize_schema(target):
    """Create database tables and upgrade schemas from earlier releases."""
    from app.models import auth  # noqa: F401 - register identity tables
    from app.models import blocks, computers, turtle_logs  # noqa: F401
    from app.models import exploration  # noqa: F401 - register planning tables
    from app.models import explorer_folder  # noqa: F401 - register personal folders
    from app.models import gps_host  # noqa: F401 - register GPS constellation metadata
    from app.models import minecraft_profile  # noqa: F401 - register private skin cache
    from app.models import mining  # noqa: F401 - register new Mine tables before import
    from app.models import building  # noqa: F401 - durable Build plans/actions
    from app.models import terrain  # noqa: F401 - register persisted section revisions
    from app.core.migrations import (
        migrate_block_state,
        migrate_manual_block_state,
        migrate_computer_fuel,
        migrate_explorer_fields,
        migrate_exploration_jobs,
        migrate_exploration_limits,
        migrate_gps_layout,
        migrate_mine_job_access,
        migrate_mine_job_kind,
        migrate_mine_protocol_identity,
        migrate_ownership,
        migrate_terrain_quota_defaults,
        migrate_world_server,
        migrate_world_tick_speed,
    )

    migrate_ownership(target)
    SQLModel.metadata.create_all(target)
    migrate_block_state(target)
    migrate_manual_block_state(target)
    migrate_computer_fuel(target)
    migrate_world_server(target)
    migrate_world_tick_speed(target)
    migrate_gps_layout(target)
    migrate_mine_job_kind(target)
    migrate_mine_job_access(target)
    migrate_mine_protocol_identity(target)
    # The Pathfinding migration loads Computer rows using the current model.
    migrate_explorer_fields(target)
    migrate_exploration_jobs(target)
    migrate_exploration_limits(target)
    migrate_terrain_quota_defaults(target)


def get_session():
    """Get database session."""
    with Session(engine) as session:
        yield session


# Type alias for dependency injection
SessionDep = Annotated[Session, Depends(get_session)]
