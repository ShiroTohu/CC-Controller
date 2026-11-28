"""Self-only cached Minecraft appearance. No public avatar enumeration."""

from hashlib import sha256
from time import time
from fastapi import APIRouter, HTTPException, Response
from app.core.database import SessionDep
from app.core.security import CurrentUser, audit
from app.core.rate_limits import rate_limits
from app.models.minecraft_profile import MinecraftProfile
from app.schemas.minecraft_profile import (
    MinecraftProfileResponse,
    MinecraftProfileSettings,
    MinecraftProfileUpdate,
)
from app.services.minecraft_skin import fetch_minecraft_skin

router = APIRouter(prefix="/auth/minecraft-profile", tags=["account"])


def metadata(row):
    return {
        "uuid": row.uuid if row else None,
        "username": row.username if row else None,
        "show_hat": row.show_hat if row else True,
        "has_skin": bool(row and row.skin_png),
        "skin_version": f"{sha256(row.skin_png).hexdigest()}:{row.updated_at}"
        if row and row.skin_png
        else None,
        "updated_at": row.updated_at if row else None,
    }


@router.get("", response_model=MinecraftProfileResponse)
def get_profile(user: CurrentUser, session: SessionDep, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    return metadata(session.get(MinecraftProfile, user.id))


@router.get("/skin")
def get_skin(user: CurrentUser, session: SessionDep):
    row = session.get(MinecraftProfile, user.id)
    if not row or not row.skin_png:
        raise HTTPException(404, "No custom skin cached")
    return Response(
        row.skin_png,
        media_type="image/png",
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )


@router.put("", response_model=MinecraftProfileResponse)
async def update_profile(
    data: MinecraftProfileUpdate,
    user: CurrentUser,
    session: SessionDep,
    response: Response,
):
    rate_limits.consume(("minecraft-skin-user", user.id), 5, burst=2)
    rate_limits.consume(("minecraft-skin-global",), 60, burst=10)
    row = session.get(MinecraftProfile, user.id)
    identity = data.identity
    # Refresh a known identity by UUID, even if its old name has been reassigned.
    if row and row.uuid and row.username and identity.lower() == row.username.lower():
        identity = row.uuid
    uuid, username, png = await fetch_minecraft_skin(identity)
    row = (
        row
        or session.get(MinecraftProfile, user.id)
        or MinecraftProfile(user_id=user.id)
    )
    row.uuid, row.username, row.skin_png, row.updated_at = uuid, username, png, time()
    session.add(row)
    session.commit()
    audit(session, "minecraft_skin_updated", user, user.id)
    session.refresh(row)
    response.headers["Cache-Control"] = "private, no-store"
    return metadata(row)


@router.patch("", response_model=MinecraftProfileResponse)
def set_hat(
    data: MinecraftProfileSettings,
    user: CurrentUser,
    session: SessionDep,
    response: Response,
):
    rate_limits.consume(("minecraft-profile-settings", user.id), 30, burst=5)
    row = session.get(MinecraftProfile, user.id) or MinecraftProfile(user_id=user.id)
    row.show_hat = data.show_hat
    session.add(row)
    session.commit()
    audit(session, "minecraft_hat_updated", user, user.id)
    session.refresh(row)
    response.headers["Cache-Control"] = "private, no-store"
    return metadata(row)


@router.delete("", response_model=MinecraftProfileResponse)
def reset_profile(user: CurrentUser, session: SessionDep, response: Response):
    rate_limits.consume(("minecraft-profile-settings", user.id), 30, burst=5)
    row = session.get(MinecraftProfile, user.id)
    if row:
        row.uuid = row.username = row.skin_png = row.updated_at = None
        session.add(row)
        session.commit()
    audit(session, "minecraft_skin_reset", user, user.id)
    response.headers["Cache-Control"] = "private, no-store"
    return metadata(row)
