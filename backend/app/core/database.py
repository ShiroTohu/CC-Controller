"""Database configuration and session management."""

from typing import Annotated
from sqlmodel import SQLModel, create_engine, Session
from fastapi import Depends

from app.core.config import get_settings

settings = get_settings()

# Create engine
engine = create_engine(
    settings.database_url,
    connect_args=settings.database_connect_args,
    echo=settings.debug,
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
    """Create database tables."""
    from app.models import auth  # noqa: F401 - register identity tables
    from app.models import exploration  # noqa: F401 - register planning tables
    from app.models import explorer_folder  # noqa: F401 - register personal folders
    from app.models import minecraft_profile  # noqa: F401 - register private skin cache
    from app.core.migrations import migrate_computer_fuel, migrate_ownership

    migrate_ownership(get_engine())
    SQLModel.metadata.create_all(get_engine())
    migrate_computer_fuel(get_engine())


def get_session():
    """Get database session."""
    with Session(engine) as session:
        yield session


# Type alias for dependency injection
SessionDep = Annotated[Session, Depends(get_session)]
