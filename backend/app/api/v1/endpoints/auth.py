"""Browser account flows and administrator-managed policy."""

from typing import Annotated, Literal
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete
from sqlalchemy.exc import IntegrityError
from sqlmodel import select

from app.core.config import get_settings
from app.core.database import SessionDep
from app.core.rate_limits import rate_limits
from app.core.security import (
    CSRF_COOKIE,
    SESSION_COOKIE,
    CurrentUser,
    audit,
    check_origin,
    cookie_name,
    digest,
    issue_session,
    expose_csrf,
    passwords,
    policy,
    require_admin,
    verify_password,
)
from app.models.auth import (
    AuditEvent,
    BrowserSession,
    OIDCIdentity,
    Organisation,
    User,
    World,
)
from app.models.auth import DeviceCredential
from app.models.auth import OneTimeToken
from app.models.computers import Computer
from app.services.access import get_scope
from app.services.auth_service import (
    consume_token,
    new_token,
    provision_user,
    user_info,
)
from app.services.world_dimensions import world_dimensions

router = APIRouter(prefix="/auth", tags=["authentication"])


class Credentials(BaseModel):
    username: str = Field(min_length=3, max_length=64, pattern=r"^[a-z0-9_.-]+$")
    password: str = Field(min_length=1, max_length=256)

    @field_validator("username", mode="before")
    @classmethod
    def normalize(cls, value):
        return value.strip().lower() if isinstance(value, str) else value


class Registration(Credentials):
    password: str = Field(min_length=12, max_length=256)
    invitation: str | None = Field(default=None, max_length=128)


class AdminUser(Registration):
    org_id: int | None = None
    role: Literal["owner", "admin", "member"] = "member"


class Invitation(BaseModel):
    role: Literal["admin", "member"] = "member"


class ResetPassword(BaseModel):
    key: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=12, max_length=256)


class OrgSettings(BaseModel):
    share_map: bool
    share_turtles: bool
    share_control: bool


UnlimitedQuota = Annotated[int, Field(strict=True, ge=0, le=0)]


class PolicySettings(BaseModel):
    registration_mode: Literal["admin", "invite", "public"]
    login_mode: Literal["password", "both", "oidc"]
    blocks_per_minute: int = Field(ge=1, le=600000)
    devices_per_user: int = Field(ge=1, le=256)
    devices_per_org: int = Field(ge=1, le=4096)
    blocks_per_user: UnlimitedQuota | Annotated[int, Field(ge=100, le=10_000_000)]
    blocks_per_org: UnlimitedQuota | Annotated[int, Field(ge=100, le=100_000_000)]


class MemberUpdate(BaseModel):
    role: Literal["owner", "admin", "member"]
    enabled: bool


class WorldCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    server_address: str = Field(default="", max_length=253)

    @field_validator("server_address")
    @classmethod
    def valid_server(cls, value):
        from app.services.server_icon import address

        address(value)
        return value.strip()


class WorldServer(BaseModel):
    server_address: str = Field(max_length=253)

    _valid_server = field_validator("server_address")(WorldCreate.valid_server.__func__)


def limit(request: Request, kind: str, maximum: int = 10, period=60):
    # Do not trust X-Forwarded-For from arbitrary clients; configure the ASGI
    # server's trusted proxy list when deploying behind a reverse proxy.
    rate_limits.consume(
        (kind, request.client.host if request.client else "unknown"), maximum, period
    )


async def invalidate(org_id=None, user_id=None):
    from app.websockets.events import client_events

    await client_events.invalidate(org_id=org_id, user_id=user_id)


@router.get("/options")
def options(session: SessionDep):
    row = policy(session)
    return {
        "registration_mode": row.registration_mode,
        "login_mode": row.login_mode,
        "oidc_available": bool(
            get_settings().oidc_issuer and get_settings().oidc_client_id
        ),
        "setup_required": session.exec(select(User.id)).first() is None,
    }


@router.post("/login")
async def login(
    data: Credentials, request: Request, response: Response, session: SessionDep
):
    check_origin(request.headers.get("origin"))
    limit(request, "login", 20)
    rate_limits.consume(("login-name", data.username), 10)
    if policy(session).login_mode == "oidc":
        raise HTTPException(403, "Use OpenID Connect to log in")
    user = session.exec(select(User).where(User.username == data.username)).first()
    valid = verify_password(data.password, user.password_hash if user else None)
    if not valid or user is None or not user.enabled:
        audit(session, "login_failed")
        raise HTTPException(401, "Invalid username or password")
    issue_session(response, session, user)
    audit(session, "login", user)
    return user_info(session, user)


@router.get("/me")
def me(user: CurrentUser, request: Request, response: Response, session: SessionDep):
    response.headers["Cache-Control"] = "no-store"
    expose_csrf(request, response, session)
    return user_info(session, user)


@router.post("/logout")
async def logout(
    user: CurrentUser, request: Request, response: Response, session: SessionDep
):
    record = session.get(
        BrowserSession, digest(request.cookies.get(cookie_name(SESSION_COOKIE), ""))
    )
    if record:
        session.delete(record)
        session.commit()
    response.delete_cookie(
        cookie_name(SESSION_COOKIE), path="/", secure=get_settings().secure_cookies
    )
    response.delete_cookie(
        cookie_name(CSRF_COOKIE), path="/", secure=get_settings().secure_cookies
    )
    audit(session, "logout", user)
    await invalidate(user_id=user.id)
    return {"ok": True}


@router.post("/register", status_code=201)
async def register(data: Registration, request: Request, session: SessionDep):
    check_origin(request.headers.get("origin"))
    limit(request, "registration", 5, 3600)
    if policy(session).login_mode == "oidc":
        raise HTTPException(403, "Use OpenID Connect registration")
    try:
        user = provision_user(
            session, data.username, data.password, invitation=data.invitation
        )
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "Username unavailable")
    audit(session, "registered", user)
    return {"ok": True}


@router.post("/invitations")
async def invite(data: Invitation, user: CurrentUser, session: SessionDep):
    require_admin(user)
    if policy(session).registration_mode == "admin":
        raise HTTPException(403, "Invitations are disabled by server policy")
    rate_limits.consume(("invite", user.id), 10)
    if data.role == "admin" and user.role != "owner":
        raise HTTPException(403, "Only owners can invite administrators")
    return new_token(session, user, "invite", 7 * 86400, role=data.role)


@router.post("/password-reset/{user_id}")
async def issue_reset(user_id: int, user: CurrentUser, session: SessionDep):
    require_admin(user)
    target = session.get(User, user_id)
    if target is None or target.org_id != user.org_id:
        raise HTTPException(404, "User not found")
    if (
        target.role in ("owner", "admin")
        and user.role != "owner"
        and target.id != user.id
    ):
        raise HTTPException(403, "Owner permission required")
    if target.is_server_admin and not user.is_server_admin:
        raise HTTPException(403, "Server administrator permission required")
    return new_token(session, user, "reset", 1800, user_id=target.id)


@router.post("/password/reset")
async def reset_password(data: ResetPassword, request: Request, session: SessionDep):
    check_origin(request.headers.get("origin"))
    limit(request, "password-reset")
    token = consume_token(session, data.key, "reset")
    user = session.get(User, token.user_id)
    if user is None or not user.enabled or user.org_id != token.org_id:
        raise HTTPException(400, "Invalid or expired key")
    user.password_hash = passwords.hash(data.password)
    session.add(user)
    session.exec(delete(BrowserSession).where(BrowserSession.user_id == user.id))
    session.exec(
        delete(OneTimeToken).where(
            (OneTimeToken.issuer_id == user.id)
            | ((OneTimeToken.kind == "reset") & (OneTimeToken.user_id == user.id))
        )
    )
    session.commit()
    audit(session, "password_reset", user)
    await invalidate(user_id=user.id)
    return {"ok": True}


@router.get("/organisation")
def organisation(user: CurrentUser, session: SessionDep):
    return session.get(Organisation, user.org_id)


@router.put("/organisation")
async def update_organisation(
    data: OrgSettings, user: CurrentUser, session: SessionDep
):
    require_admin(user)
    if data.share_control and not data.share_turtles:
        raise HTTPException(400, "Enable turtle visibility before sharing control")
    org = session.get(Organisation, user.org_id)
    for key, value in data.model_dump().items():
        setattr(org, key, value)
    session.add(org)
    session.commit()
    audit(session, "organisation_policy_updated", user)
    await invalidate(org_id=user.org_id)
    session.refresh(org)
    return org


@router.get("/members")
def members(user: CurrentUser, session: SessionDep):
    require_admin(user)
    return [
        {
            "id": row.id,
            "username": row.username,
            "role": row.role,
            "enabled": row.enabled,
        }
        for row in session.exec(select(User).where(User.org_id == user.org_id)).all()
    ]


@router.put("/members/{user_id}")
async def update_member(
    user_id: int, data: MemberUpdate, user: CurrentUser, session: SessionDep
):
    require_admin(user)
    target = session.get(User, user_id)
    if target is None or target.org_id != user.org_id:
        raise HTTPException(404, "User not found")
    if user.role != "owner" and (target.role != "member" or data.role != "member"):
        raise HTTPException(403, "Only owners can manage administrator roles")
    if target.is_server_admin and not user.is_server_admin:
        raise HTTPException(403, "Server administrator permission required")
    if target.role == "owner" and (data.role != "owner" or not data.enabled):
        owners = session.exec(
            select(User).where(
                User.org_id == user.org_id, User.role == "owner", User.enabled.is_(True)
            )
        ).all()  # noqa: E712
        if len(owners) <= 1:
            raise HTTPException(409, "Cannot remove the last organisation owner")
    if target.is_server_admin and not data.enabled:
        administrators = session.exec(
            select(User).where(User.is_server_admin.is_(True), User.enabled.is_(True))
        ).all()  # noqa: E712
        if len(administrators) <= 1:
            raise HTTPException(409, "Cannot disable the last server administrator")
    target.role, target.enabled = data.role, data.enabled
    session.add(target)
    if not target.enabled:
        session.exec(delete(BrowserSession).where(BrowserSession.user_id == target.id))
        for credential in session.exec(
            select(DeviceCredential).where(
                DeviceCredential.computer_id.in_(
                    select(Computer.id).where(Computer.owner_id == target.id)
                )
            )
        ).all():
            credential.revoked = True
            session.add(credential)
    session.commit()
    audit(session, "membership_updated", user, user_id)
    await invalidate(org_id=user.org_id)
    from app.services.device_service import disconnect_user

    if not target.enabled:
        await disconnect_user(target.id)
    return {"ok": True}


@router.post("/worlds", status_code=201)
async def create_world(data: WorldCreate, user: CurrentUser, session: SessionDep):
    require_admin(user)
    if len(session.exec(select(World).where(World.org_id == user.org_id)).all()) >= 100:
        raise HTTPException(409, "World limit reached")
    world = World(
        org_id=user.org_id, name=data.name, server_address=data.server_address
    )
    session.add(world)
    session.commit()
    session.refresh(world)
    audit(session, "world_created", user, world.id)
    session.refresh(world)
    return world


@router.put("/worlds/{world_id}/server")
def update_world_server(
    world_id: int, data: WorldServer, user: CurrentUser, session: SessionDep
):
    require_admin(user)
    world = session.get(World, world_id)
    if not world or world.org_id != user.org_id:
        raise HTTPException(404, "World not found")
    world.server_address = data.server_address
    session.add(world)
    session.commit()
    session.refresh(world)
    audit(session, "world_server_updated", user, world.id)
    return world


@router.get("/worlds/{world_id}/icon")
async def world_icon(world_id: int, user: CurrentUser, session: SessionDep):
    from app.services.server_icon import server_icon

    world = session.get(World, world_id)
    if not world or world.org_id != user.org_id:
        raise HTTPException(404, "World not found")
    rate_limits.consume(("world-icon", user.id), 120, burst=100)
    return {"icon": await server_icon(world.server_address)}


@router.get("/worlds/{world_id}/dimensions")
def list_world_dimensions(world_id: int, user: CurrentUser, session: SessionDep) -> dict[str, bool]:
    return world_dimensions(session, get_scope(session, user, world_id))


class WorldAnimation(BaseModel):
    tick_speed: float = Field(strict=True, ge=1, le=1000, allow_inf_nan=False)


@router.put("/worlds/{world_id}/animation")
def update_world_animation(
    world_id: int, data: WorldAnimation, user: CurrentUser, session: SessionDep
):
    require_admin(user)
    world = session.get(World, world_id)
    if not world or world.org_id != user.org_id:
        raise HTTPException(404, "World not found")
    world.tick_speed = data.tick_speed
    session.add(world)
    session.commit()
    session.refresh(world)
    audit(session, "world_animation_updated", user, world.id)
    session.refresh(world)
    return world


@router.get("/server")
def server_settings(user: CurrentUser, session: SessionDep):
    require_admin(user, server=True)
    return policy(session)


@router.put("/server")
async def update_server(data: PolicySettings, user: CurrentUser, session: SessionDep):
    require_admin(user, server=True)
    if data.login_mode != "password" and not (
        get_settings().oidc_issuer and get_settings().oidc_client_id
    ):
        raise HTTPException(400, "Configure OIDC on the server first")
    if (
        data.login_mode == "oidc"
        and not session.exec(
            select(OIDCIdentity).where(
                OIDCIdentity.user_id == user.id,
                OIDCIdentity.issuer == get_settings().oidc_issuer,
            )
        ).first()
    ):
        raise HTTPException(
            409, "Link your OIDC identity before disabling password login"
        )
    row = policy(session)
    for key, value in data.model_dump().items():
        setattr(row, key, value)
    session.add(row)
    session.commit()
    audit(session, "server_policy_updated", user)
    await invalidate()
    session.refresh(row)
    return row


@router.post("/users", status_code=201)
async def create_user(data: AdminUser, user: CurrentUser, session: SessionDep):
    require_admin(user, server=True)
    try:
        target = provision_user(
            session,
            data.username,
            data.password,
            administrative=True,
            admin_org=data.org_id,
            role=data.role,
        )
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "Username unavailable")
    audit(session, "account_created", user, target.id)
    return {
        "id": target.id,
        "username": target.username,
        "org_id": target.org_id,
        "role": target.role,
    }


@router.get("/audit")
def audit_events(user: CurrentUser, session: SessionDep):
    require_admin(user)
    return session.exec(
        select(AuditEvent)
        .where(AuditEvent.org_id == user.org_id)
        .order_by(AuditEvent.id.desc())
        .limit(200)
    ).all()


@router.get("/server/audit")
def server_audit_events(user: CurrentUser, session: SessionDep):
    require_admin(user, server=True)
    return session.exec(
        select(AuditEvent).order_by(AuditEvent.id.desc()).limit(200)
    ).all()
