"""Test configuration and fixtures."""
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, StaticPool

from app.main import app
from app.core.database import get_session, set_engine_override, clear_engine_override


@pytest.fixture(name="session")
def session_fixture():
    """Create a test database session."""
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SQLModel.metadata.create_all(engine)
    
    # Override the engine for WebSocket handlers
    set_engine_override(engine)
    
    try:
        with Session(engine) as session:
            yield session
    finally:
        # Clear the override after the test
        clear_engine_override()


@pytest.fixture(name="client")
def client_fixture(session: Session):
    """Create a test client with overridden dependencies."""
    def get_session_override():
        return session

    app.dependency_overrides[get_session] = get_session_override
    try:
        # Share a single ASGI event loop across concurrent browser/turtle sockets.
        with TestClient(app) as client:
            yield client
    finally:
        app.dependency_overrides.clear()
