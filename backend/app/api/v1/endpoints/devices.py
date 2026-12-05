from fastapi import APIRouter, HTTPException, Request, Response
from typing import Literal
from pydantic import BaseModel, Field, model_validator, ValidationError
from app.schemas.gps import GPSLayout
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
    gps_role: Literal["center", "east", "south", "above"] | None = None
    gps_rotation: Literal[0, 90, 180, 270] = 0
    gps_setup_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


class Enrollment(PositionMessage):
    op: Literal["enroll", "gps-layout"] = "enroll"
    device_type: Literal["turtle", "gps"] = "turtle"
    key: str = Field(min_length=1, max_length=128)
    minecraft_id: int = Field(ge=0, le=2147483647)
    gps_layout: GPSLayout | None = None

    @model_validator(mode="after")
    def validate_gps_layout(self):
        if self.gps_layout is not None:
            if self.device_type != "gps" or any(
                getattr(self, axis) != value
                for axis, value in self.gps_layout.position().items()
            ):
                raise ValueError("GPS position must match the chosen role and center")
        return self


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
    if data.gps_role is not None:
        from app.services.gps_setup import bind_setup_key

        return bind_setup_key(
            session,
            user,
            scope,
            lambda: new_token(
                session,
                user,
                "enroll",
                1800,
                world_id=scope.world_id,
                dimension=scope.dimension,
            ),
            data.gps_role,
            data.gps_rotation,
            data.gps_setup_id,
        )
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
        from app.models.gps_host import GPSSetupKey
        from app.core.security import digest
        from app.services.gps_setup import resolve_setup_key, enrollment_layout

        gps_setup_id = None
        layout = data.gps_layout
        if data.op == "gps-layout":
            setup, binding, center = resolve_setup_key(session, data.key)
            resolved = (
                GPSLayout(center=center, role=binding.role, rotation=setup.rotation)
                if center
                else None
            )
            return {
                "role": binding.role,
                "rotation": setup.rotation,
                "center": center.model_dump() if center else None,
                "position": resolved.position() if resolved else None,
                "setup_id": setup.id,
                "revision": setup.revision,
            }
        if session.get(GPSSetupKey, digest(data.key.strip())):
            if data.device_type != "gps":
                raise HTTPException(422, "GPS setup keys can only enroll GPS hosts")
            gps_setup_id, layout = enrollment_layout(session, data.key, data)
        result = enroll(
            session,
            data.key,
            data.minecraft_id,
            data.model_dump(
                exclude={"key", "minecraft_id", "device_type", "gps_layout", "op"}
            ),
            device_type=data.device_type,
            gps_layout=layout,
            gps_setup_id=gps_setup_id,
        )
    except ValidationError:
        session.rollback()
        raise HTTPException(422, "GPS layout exceeds coordinate bounds")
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
