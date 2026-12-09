"""OIDC authorization code + PKCE, explicit linking, and verified ID tokens."""

import secrets
from time import time
from urllib.parse import urlsplit
import httpx
from authlib.integrations.httpx_client import AsyncOAuth2Client
from authlib.jose import JsonWebToken
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete
from sqlalchemy.exc import IntegrityError
from sqlmodel import select

from app.api.v1.endpoints.auth import limit
from app.core.config import get_settings
from app.core.database import SessionDep
from app.core.observability import LogEvent, log_event
from app.core.security import (
    CurrentUser,
    audit,
    check_origin,
    digest,
    find_session,
    cookie_name,
    issue_session,
    policy,
    require_admin,
)
from app.models.auth import OIDCFlow, OIDCIdentity, User
from app.services.auth_service import provision_user

router = APIRouter(prefix="/auth/oidc", tags=["OIDC"])
HTTPClient = httpx.AsyncClient


class OIDCStart(BaseModel):
    invitation: str | None = Field(default=None, max_length=128)
    username: str | None = Field(default=None, pattern=r"^[a-z0-9_.-]{3,64}$")
    link: bool = False


def checked_url(url: str):
    parsed = urlsplit(url)
    local = parsed.hostname in ("localhost", "127.0.0.1", "::1")
    if (
        (parsed.scheme != "https" and not (parsed.scheme == "http" and local))
        or parsed.username
        or parsed.password
    ):
        raise HTTPException(
            503, "OIDC endpoints require HTTPS (except loopback development)"
        )
    return url


async def metadata():
    settings = get_settings()
    if not settings.oidc_issuer or not settings.oidc_client_id:
        raise HTTPException(503, "OIDC is not configured")
    issuer = checked_url(settings.oidc_issuer)
    async with HTTPClient(timeout=10, follow_redirects=False) as client:
        result = await client.get(
            issuer.rstrip("/") + "/.well-known/openid-configuration"
        )
        result.raise_for_status()
        data = result.json()
    if data.get("issuer") != issuer:
        raise HTTPException(503, "OIDC issuer mismatch")
    for key in ("authorization_endpoint", "token_endpoint", "jwks_uri"):
        checked_url(data[key])
    return data


def verify_id_token(encoded: str, jwks: dict, nonce: str):
    settings = get_settings()
    if len(encoded) > 16384:
        raise ValueError("ID token too large")
    algorithms = [
        alg for alg in settings.oidc_allowed_algorithms if alg in ("RS256", "ES256")
    ]
    if not algorithms:
        raise ValueError("No supported signing algorithm configured")
    claims = JsonWebToken(algorithms).decode(
        encoded,
        jwks,
        claims_options={
            "iss": {"essential": True, "value": settings.oidc_issuer},
            "aud": {"essential": True, "value": settings.oidc_client_id},
            "exp": {"essential": True},
            "iat": {"essential": True},
            "sub": {"essential": True},
            "nonce": {"essential": True, "value": nonce},
        },
    )
    claims.validate(leeway=30)
    audiences = claims.get("aud")
    if (isinstance(audiences, list) and len(audiences) > 1) or "azp" in claims:
        if claims.get("azp") != settings.oidc_client_id:
            raise ValueError("Invalid authorized party")
    if not isinstance(claims["sub"], str) or not 1 <= len(claims["sub"]) <= 255:
        raise ValueError("Invalid subject")
    return claims


@router.post("/start")
async def start(
    data: OIDCStart, request: Request, response: Response, session: SessionDep
):
    check_origin(request.headers.get("origin"))
    limit(request, "oidc-start", 10)
    if policy(session).login_mode == "password":
        raise HTTPException(403, "OIDC login is disabled")
    link_user = None
    if data.link:
        from app.core.security import current_user

        link_user = current_user(request, session)
    try:
        discovery = await metadata()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, "OIDC provider discovery failed")
    state, nonce, verifier = (
        secrets.token_urlsafe(32),
        secrets.token_urlsafe(32),
        secrets.token_urlsafe(48),
    )
    session.exec(delete(OIDCFlow).where(OIDCFlow.expires_at < time()))
    session.add(
        OIDCFlow(
            state_hash=digest(state),
            nonce=nonce,
            verifier=verifier,
            expires_at=time() + 600,
            invitation_hash=digest(data.invitation.strip())
            if data.invitation
            else None,
            username=data.username,
            link_user_id=link_user.id if link_user else None,
        )
    )
    session.commit()
    settings = get_settings()
    async with AsyncOAuth2Client(
        settings.oidc_client_id, code_challenge_method="S256"
    ) as client:
        uri, _ = client.create_authorization_url(
            discovery["authorization_endpoint"],
            state=state,
            redirect_uri=settings.public_base_url.rstrip("/")
            + "/api/v1/auth/oidc/callback",
            scope="openid profile",
            nonce=nonce,
            code_verifier=verifier,
        )
    response.set_cookie(
        cookie_name("cc_oidc"),
        state,
        httponly=True,
        secure=settings.secure_cookies,
        samesite="none" if settings.cookie_samesite == "none" else "lax",
        max_age=600,
        path="/",
    )
    response.headers["Cache-Control"] = "no-store"
    return {"url": uri}


@router.get("/callback")
async def callback(
    request: Request, session: SessionDep, state: str = "", code: str = ""
):
    limit(request, "oidc-callback", 20)
    if policy(session).login_mode == "password":
        raise HTTPException(403, "OIDC login is disabled")
    if (
        not state
        or not code
        or len(state) > 256
        or len(code) > 4096
        or not secrets.compare_digest(
            state, request.cookies.get(cookie_name("cc_oidc"), "")
        )
    ):
        raise HTTPException(400, "Invalid OIDC state")
    flow = session.get(OIDCFlow, digest(state))
    if flow is None or flow.expires_at <= time():
        raise HTTPException(400, "OIDC flow expired")
    # Delete before exchanging the code; callbacks cannot be replayed in parallel.
    values = flow.model_dump()
    removed = session.exec(
        delete(OIDCFlow).where(OIDCFlow.state_hash == flow.state_hash)
    )
    session.commit()
    if removed.rowcount != 1:
        raise HTTPException(400, "OIDC flow already used")
    settings = get_settings()
    try:
        discovery = await metadata()
        async with AsyncOAuth2Client(
            settings.oidc_client_id,
            settings.oidc_client_secret or None,
            token_endpoint_auth_method="client_secret_basic"
            if settings.oidc_client_secret
            else "none",
            timeout=10,
        ) as client:
            token = await client.fetch_token(
                discovery["token_endpoint"],
                code=code,
                redirect_uri=settings.public_base_url.rstrip("/")
                + "/api/v1/auth/oidc/callback",
                code_verifier=values["verifier"],
                grant_type="authorization_code",
            )
        async with HTTPClient(timeout=10, follow_redirects=False) as client:
            result = await client.get(discovery["jwks_uri"])
            result.raise_for_status()
            claims = verify_id_token(token["id_token"], result.json(), values["nonce"])
    except Exception:
        audit(session, "oidc_verification_failed")
        log_event(LogEvent.OIDC_VERIFICATION_FAILED)
        raise HTTPException(401, "OIDC verification failed")
    identity = session.exec(
        select(OIDCIdentity).where(
            OIDCIdentity.issuer == settings.oidc_issuer,
            OIDCIdentity.subject == claims["sub"],
        )
    ).first()
    try:
        if values["link_user_id"] is not None:
            user, _ = find_session(request, session)
            if user.id != values["link_user_id"] or (
                identity and identity.user_id != user.id
            ):
                raise HTTPException(
                    409, "Identity is already linked or linking session changed"
                )
        elif identity:
            user = session.get(User, identity.user_id)
        else:
            username = (
                values["username"]
                or "oidc-" + digest(settings.oidc_issuer + "\0" + claims["sub"])[:16]
            )
            user = provision_user(
                session,
                username,
                None,
                invitation=values["invitation_hash"],
                invitation_is_hash=True,
            )
        if user is None or not user.enabled:
            raise HTTPException(403, "Account disabled")
        if identity is None:
            session.add(
                OIDCIdentity(
                    issuer=settings.oidc_issuer, subject=claims["sub"], user_id=user.id
                )
            )
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(
            409, "Account or identity already exists; explicitly link from your account"
        )
    response = RedirectResponse(
        (settings.frontend_base_url or settings.public_base_url).rstrip("/") + "/",
        status_code=303,
    )
    response.delete_cookie(
        cookie_name("cc_oidc"), path="/", secure=settings.secure_cookies
    )
    issue_session(response, session, user)
    audit(session, "oidc_login", user)
    log_event(
        LogEvent.OIDC_LINKED
        if values["link_user_id"] is not None
        else LogEvent.OIDC_LOGIN
    )
    return response


class IdentityBinding(BaseModel):
    subject: str = Field(min_length=1, max_length=255)


@router.post("/users/{user_id}")
async def bind_identity(
    user_id: int, data: IdentityBinding, user: CurrentUser, session: SessionDep
):
    require_admin(user, server=True)
    if not get_settings().oidc_issuer:
        raise HTTPException(503, "OIDC is not configured")
    target = session.get(User, user_id)
    if target is None:
        raise HTTPException(404, "User not found")
    session.add(
        OIDCIdentity(
            issuer=get_settings().oidc_issuer, subject=data.subject, user_id=target.id
        )
    )
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "Identity already linked")
    audit(session, "oidc_identity_bound", user, target.id)
    return {"ok": True}
