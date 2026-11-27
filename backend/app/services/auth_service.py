"""Account and single-use token operations; no untrusted ownership fields."""

import secrets
from time import time
from fastapi import HTTPException
from sqlalchemy import update
from sqlalchemy import or_
from sqlmodel import Session, select

from app.core.security import audit, digest, passwords, policy
from app.models.auth import OneTimeToken, Organisation, User, World


def user_info(session: Session, user: User):
    org = session.get(Organisation, user.org_id)
    return {
        "id": user.id,
        "username": user.username,
        "org_id": user.org_id,
        "role": user.role,
        "is_server_admin": user.is_server_admin,
        "organisation": org.model_dump(),
        "worlds": [
            world.model_dump()
            for world in session.exec(
                select(World).where(World.org_id == user.org_id)
            ).all()
        ],
    }


def new_token(session: Session, actor: User, kind: str, ttl: int, **fields):
    # Prune expired/consumed token rows; their security events remain in audit.
    for expired in session.exec(
        select(OneTimeToken).where(
            or_(OneTimeToken.expires_at < time(), OneTimeToken.used_at.is_not(None))
        )
    ).all():  # noqa: E711
        session.delete(expired)
    active = session.exec(
        select(OneTimeToken).where(
            OneTimeToken.issuer_id == actor.id, OneTimeToken.kind == kind
        )
    ).all()
    if len(active) >= 100:
        raise HTTPException(429, "Active key limit reached")
    token = secrets.token_hex(16)
    row = OneTimeToken(
        token_hash=digest(token),
        kind=kind,
        issuer_id=actor.id,
        org_id=actor.org_id,
        expires_at=time() + ttl,
        **fields,
    )
    session.add(row)
    session.commit()
    audit(
        session,
        f"{kind}_issued",
        actor,
        fields.get("computer_id", fields.get("user_id", "")),
    )
    return {"key": token, "expires_at": row.expires_at}


def consume_token(session: Session, token: str, kind: str, *, already_hashed=False):
    hashed = token if already_hashed else digest(token.strip())
    row = session.get(OneTimeToken, hashed)
    if (
        row is None
        or row.kind != kind
        or row.used_at is not None
        or row.expires_at <= time()
    ):
        raise HTTPException(400, "Invalid or expired key")
    issuer = session.get(User, row.issuer_id)
    if issuer is None or not issuer.enabled or issuer.org_id != row.org_id:
        raise HTTPException(400, "Invalid or expired key")
    if kind in ("invite", "reset") and issuer.role not in ("owner", "admin"):
        raise HTTPException(
            403, "The key issuer no longer has administrator permission"
        )
    if kind == "invite" and row.role == "admin" and issuer.role != "owner":
        raise HTTPException(403, "The key issuer no longer has owner permission")
    if kind == "reset":
        target = session.get(User, row.user_id)
        if target and (
            (
                target.role in ("owner", "admin")
                and issuer.role != "owner"
                and issuer.id != target.id
            )
            or (target.is_server_admin and not issuer.is_server_admin)
        ):
            raise HTTPException(403, "The key issuer no longer has reset permission")
    result = session.exec(
        update(OneTimeToken)
        .where(
            OneTimeToken.token_hash == hashed,
            OneTimeToken.kind == kind,
            OneTimeToken.used_at.is_(None),
            OneTimeToken.expires_at > time(),  # noqa: E711
        )
        .values(used_at=time())
    )
    if result.rowcount != 1:
        raise HTTPException(400, "Key already used")
    # Caller commits account/device mutation in the same transaction.
    return row


def provision_user(
    session: Session,
    username: str,
    password: str | None,
    *,
    invitation: str | None = None,
    admin_org: int | None = None,
    role="member",
    administrative=False,
    invitation_is_hash=False,
):
    if session.exec(select(User).where(User.username == username)).first():
        raise HTTPException(409, "Username unavailable")
    config = policy(session)
    if not administrative and config.registration_mode == "admin":
        raise HTTPException(403, "Accounts must be created by a server administrator")
    if invitation:
        token = consume_token(
            session, invitation, "invite", already_hashed=invitation_is_hash
        )
        org_id, role = token.org_id, token.role
    elif admin_org is not None and administrative:
        if session.get(Organisation, admin_org) is None:
            raise HTTPException(404, "Organisation not found")
        org_id = admin_org
    elif administrative or config.registration_mode == "public":
        org = Organisation(name=f"{username}'s organisation")
        session.add(org)
        session.flush()
        session.add(World(org_id=org.id, name="Default world"))
        org_id, role = org.id, "owner"
    else:
        raise HTTPException(403, "An invitation is required")
    user = User(
        username=username,
        password_hash=passwords.hash(password) if password else None,
        org_id=org_id,
        role=role,
    )
    session.add(user)
    session.flush()
    return user
