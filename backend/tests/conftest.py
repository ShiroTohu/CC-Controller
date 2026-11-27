"""Test configuration and fixtures."""
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, StaticPool

from app.main import app
from app.core.database import get_session, set_engine_override, clear_engine_override
from app.core.rate_limits import rate_limits
from app.models.auth import Organisation, User, World
from app.core.security import passwords

TEST_PASSWORD = "test-password-long-enough"
TEST_HASH = passwords.hash(TEST_PASSWORD)


@pytest.fixture(autouse=True)
def clear_rate_limits():
    rate_limits.buckets.clear()
    yield
    rate_limits.buckets.clear()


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


@pytest.fixture(name="anonymous_client")
def anonymous_client_fixture(session: Session):
    """Create a test client with overridden dependencies."""
    def get_session_override():
        return session

    app.dependency_overrides[get_session] = get_session_override
    try:
        # Share a single ASGI event loop across concurrent browser/turtle sockets.
        with TestClient(app, headers={"Origin": "http://localhost:5173"}) as client:
            yield client
    finally:
        app.dependency_overrides.clear()


@pytest.fixture(name="client")
def client_fixture(anonymous_client, session):
    session.add(Organisation(id=1, name="Test organisation"))
    session.add(World(id=1, org_id=1, name="Test world"))
    session.add(User(id=1, org_id=1, username="admin", password_hash=TEST_HASH,
                     role="owner", is_server_admin=True))
    session.commit()
    response = anonymous_client.post("/api/v1/auth/login", json={"username": "admin", "password": TEST_PASSWORD})
    assert response.status_code == 200
    anonymous_client.headers["X-CSRF-Token"] = anonymous_client.cookies["cc_csrf"]
    return anonymous_client
