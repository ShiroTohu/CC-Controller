from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy import delete

from app.api.v1.endpoints.auth import limit
from app.core.database import SessionDep
from app.core.rate_limits import rate_limits
from app.core.security import CurrentUser, audit
from app.models.auth import DeviceCredential, OneTimeToken
from app.models.computers import Computer
from app.schemas.telemetry import PositionMessage
from app.services.access import can_manage_device, get_scope
from app.services.auth_service import new_token
from app.services.device_service import disconnect_device, enroll

router = APIRouter(tags=["enrollment"])


class EnrollmentKey(BaseModel):
    world_id: int | None = None
    dimension: str = Field(default="minecraft:overworld", max_length=100)
    computer_id: int | None = None


class Enrollment(PositionMessage):
    key: str = Field(min_length=1, max_length=128)
    minecraft_id: int = Field(ge=0, le=2147483647)


@router.post("/enrollment-keys")
async def issue_key(
    data: EnrollmentKey, user: CurrentUser, response: Response, session: SessionDep
):
    rate_limits.consume(("enrollment-key", user.id), 5)
    response.headers["Cache-Control"] = "no-store"
    if data.computer_id is not None:
        computer = session.get(Computer, data.computer_id)
        can_manage_device(user, computer)
        return new_token(
            session,
            user,
            "enroll",
            1800,
            computer_id=computer.id,
            user_id=computer.owner_id,
            world_id=computer.world_id,
            dimension=computer.dimension,
        )
    scope = get_scope(session, user, data.world_id, data.dimension)
    return new_token(
        session,
        user,
        "enroll",
        1800,
        world_id=scope.world_id,
        dimension=scope.dimension,
    )


@router.post("/auth/device/enroll")
async def enroll_device(
    data: Enrollment, request: Request, response: Response, session: SessionDep
):
    # Machine endpoint: no browser session, CSRF cookie, or enrollment key in URL.
    limit(request, "enrollment-attempt", 10)
    response.headers["Cache-Control"] = "no-store"
    try:
        result = enroll(
            session,
            data.key,
            data.minecraft_id,
            data.model_dump(exclude={"key", "minecraft_id"}),
        )
    except IntegrityError:
        session.rollback()
        raise HTTPException(
            409, "Coordinates already occupied; correct the turtle position and retry"
        )
    except HTTPException:
        session.rollback()
        audit(session, "enrollment_failed")
        raise
    await disconnect_device(result["device_id"])
    return result


@router.post("/devices/{computer_id}/revoke")
async def revoke(computer_id: int, user: CurrentUser, session: SessionDep):
    computer = session.get(Computer, computer_id)
    can_manage_device(user, computer)
    credential = session.get(DeviceCredential, computer_id)
    if credential:
        credential.revoked = True
        session.add(credential)
    computer.online = False
    session.add(computer)
    session.exec(
        delete(OneTimeToken).where(
            OneTimeToken.kind == "enroll", OneTimeToken.computer_id == computer_id
        )
    )
    session.commit()
    audit(session, "device_revoked", user, computer_id)
    await disconnect_device(computer_id)
    from app.websockets.events import client_events

    await client_events.invalidate(org_id=user.org_id)
    return {"ok": True}


@router.post("/enrollment-keys/revoke")
async def revoke_pending_keys(user: CurrentUser, session: SessionDep):
    session.exec(
        delete(OneTimeToken).where(
            OneTimeToken.kind == "enroll", OneTimeToken.issuer_id == user.id
        )
    )
    session.commit()
    audit(session, "enrollment_keys_revoked", user)
    return {"ok": True}
