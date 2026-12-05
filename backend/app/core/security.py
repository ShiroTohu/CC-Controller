"""Browser sessions, CSRF, origin checks and password hashing."""

import hashlib
import secrets
from time import time
from urllib.parse import urlsplit

from fastapi import Depends, HTTPException, Request, Response
from pwdlib import PasswordHash
from sqlalchemy import delete
from sqlmodel import Session, select
from typing import Annotated

from app.core.config import get_settings
from app.core.database import SessionDep
from app.models.auth import AuditEvent, BrowserSession, ServerPolicy, User

passwords = PasswordHash.recommended()
_dummy_password = passwords.hash(secrets.token_urlsafe(32))
SESSION_COOKIE = "cc_session"
CSRF_COOKIE = "cc_csrf"


def cookie_name(name: str) -> str:
    return ("__Host-" if get_settings().secure_cookies else "") + name


def digest(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def origin_allowed(origin: str | None) -> bool:
    settings = get_settings()
    public = urlsplit(settings.public_base_url)
    allowed = {*settings.cors_origins, f"{public.scheme}://{public.netloc}"}
    return origin is not None and origin in allowed


def check_origin(origin: str | None):
    if not origin_allowed(origin):
        raise HTTPException(403, "Untrusted or missing Origin")


def policy(session: Session) -> ServerPolicy:
    row = session.get(ServerPolicy, 1)
    if row is None:
        row = ServerPolicy()
        session.add(row)
        session.commit()
    return row


def audit(session: Session, action: str, actor: User | None = None, target=""):
    session.add(
        AuditEvent(
            action=action,
            actor_id=actor.id if actor else None,
            org_id=actor.org_id if actor else None,
            target=str(target)[:200],
        )
    )
    session.flush()
    old = (
        select(AuditEvent.id)
        .order_by(AuditEvent.id.desc())
        .offset(get_settings().audit_retention)
    )
    session.exec(delete(AuditEvent).where(AuditEvent.id.in_(old)))
    session.commit()


def find_session(connection, session: Session):
    token = connection.cookies.get(cookie_name(SESSION_COOKIE), "")
    record = session.get(BrowserSession, digest(token)) if token else None
    if record is None or record.expires_at <= time():
        raise HTTPException(401, "Login required")
    user = session.get(User, record.user_id)
    if user is None or not user.enabled:
        raise HTTPException(401, "Login required")
    return user, record


def current_user(request: Request, session: SessionDep) -> User:
    user, record = find_session(request, session)
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        check_origin(request.headers.get("origin"))
        token = request.headers.get("x-csrf-token", "")
        if not token or not secrets.compare_digest(record.csrf_hash, digest(token)):
            raise HTTPException(403, "Invalid CSRF token")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def issue_session(response: Response, session: Session, user: User):
    token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    settings = get_settings()
    # Expired credentials are never accepted, but also prune their storage.
    for old in session.exec(
        select(BrowserSession).where(BrowserSession.expires_at <= time())
    ).all():
        session.delete(old)
    # Bound concurrent sessions per user, oldest first.
    existing = session.exec(
        select(BrowserSession)
        .where(BrowserSession.user_id == user.id)
        .order_by(BrowserSession.expires_at.desc())
    ).all()
    for old in existing[9:]:
        session.delete(old)
    session.add(
        BrowserSession(
            token_hash=digest(token),
            user_id=user.id,
            csrf_hash=digest(csrf),
            expires_at=time() + settings.session_ttl_seconds,
        )
    )
    session.commit()
    response.set_cookie(
        cookie_name(SESSION_COOKIE),
        token,
        httponly=True,
        secure=settings.secure_cookies,
        samesite=settings.cookie_samesite,
        max_age=settings.session_ttl_seconds,
        path="/",
    )
    response.set_cookie(
        cookie_name(CSRF_COOKIE),
        csrf,
        httponly=False,
        secure=settings.secure_cookies,
        samesite=settings.cookie_samesite,
        max_age=settings.session_ttl_seconds,
        path="/",
    )
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-CSRF-Token"] = csrf


def expose_csrf(request: Request, response: Response, session: Session):
    """Return this session's CSRF via CORS-readable headers, never a URL/storage token."""
    _, record = find_session(request, session)
    csrf = request.cookies.get(cookie_name(CSRF_COOKIE), "")
    if csrf and secrets.compare_digest(record.csrf_hash, digest(csrf)):
        response.headers["X-CSRF-Token"] = csrf


def verify_password(password: str, stored: str | None) -> bool:
    try:
        valid = passwords.verify(password, stored or _dummy_password)
        return bool(stored) and valid
    except Exception:
        # Hash parser exceptions must not expose whether an account exists.
        return False


def require_admin(user: User, *, server=False):
    if (server and not user.is_server_admin) or (
        not server and user.role not in ("owner", "admin")
    ):
        raise HTTPException(403, "Administrator permission required")
