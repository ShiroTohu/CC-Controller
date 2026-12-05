"""Isolated real API for the cross-origin browser test. Never opens the normal DB."""

import os
from pathlib import Path
import sys
import tempfile
import atexit

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
file = tempfile.NamedTemporaryFile(
    prefix="remote-api-", suffix=".sqlite", dir="/tmp/opencode", delete=False
)
file.close()
atexit.register(lambda: Path(file.name).unlink(missing_ok=True))
os.environ.update(
    DATABASE_URL="sqlite:///" + file.name,
    PUBLIC_BASE_URL="http://127.0.0.1:18080",
    CORS_ORIGINS='["http://127.0.0.1:15173"]',
    SECURE_COOKIES="false",
    COOKIE_SAMESITE="lax",
    FRONTEND_BASE_URL="",
    OTEL_ENABLED="false",
)

if __name__ == "__main__":
    import uvicorn
    from app.main import app
    from sqlmodel import Session
    from app.core.database import create_db_and_tables, get_engine
    from app.core.security import passwords
    from app.models.auth import Organisation, User, World

    create_db_and_tables()
    with Session(get_engine()) as session:
        session.add(Organisation(id=1, name="Remote fixture"))
        session.add(World(id=1, org_id=1, name="Remote world"))
        session.add(
            User(
                id=1,
                org_id=1,
                username="remote-admin",
                password_hash=passwords.hash("synthetic-remote-password"),
                role="owner",
                is_server_admin=True,
            )
        )
        session.commit()
    try:
        uvicorn.run(app, host="127.0.0.1", port=18080, log_level="warning")
    finally:
        get_engine().dispose()
        Path(file.name).unlink(missing_ok=True)
