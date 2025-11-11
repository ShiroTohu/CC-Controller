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
    echo=settings.debug
)


def create_db_and_tables():
    """Create database tables."""
    SQLModel.metadata.create_all(engine)


def get_session():
    """Get database session."""
    with Session(engine) as session:
        yield session


# Type alias for dependency injection
SessionDep = Annotated[Session, Depends(get_session)]

