"""Device credentials are capabilities for one server-assigned computer only."""

import secrets
from contextlib import suppress
from fastapi import HTTPException
from sqlalchemy import func, text
from sqlmodel import Session, select

from app.core.database import get_engine
from app.core.rate_limits import block_upload_burst, rate_limits, MANUAL_TELEMETRY_LIMIT
from app.core.security import audit, digest, policy
from app.models.auth import DeviceCredential, User
from app.models.blocks import Block
from app.models.computers import Computer
from app.services.auth_service import consume_token
from app.websockets.manager import computer_manager


def authenticate_device(session: Session, authorization: str | None):
    if (
        not authorization
        or not authorization.startswith("Bearer ")
        or len(authorization) > 256
    ):
        raise HTTPException(401, "Enrollment required")
    credential = session.exec(
        select(DeviceCredential).where(
            DeviceCredential.token_hash == digest(authorization[7:])
        )
    ).first()
    computer = (
        session.get(Computer, credential.computer_id)
        if credential and not credential.revoked
        else None
    )
    user = (
        session.get(User, computer.owner_id) if computer and computer.owner_id else None
    )
    if user is None or not user.enabled or user.org_id != computer.org_id:
        raise HTTPException(401, "Enrollment required")
    return computer, user


def enroll(
    session: Session,
    key: str,
    minecraft_id: int,
    pose: dict,
    *,
    device_type="turtle",
    gps_layout=None,
    gps_setup_id=None,
):
    config = policy(session)
    token = consume_token(session, key, "enroll")
    owner = session.get(User, token.user_id or token.issuer_id)
    if owner is None or not owner.enabled or owner.org_id != token.org_id:
        raise HTTPException(400, "Invalid or expired key")
    computer = session.get(Computer, token.computer_id) if token.computer_id else None
    if token.computer_id and (
        computer is None
        or computer.owner_id != owner.id
        or computer.org_id != token.org_id
    ):
        raise HTTPException(400, "Invalid or expired key")
    issuer = session.get(User, token.issuer_id)
    if (
        computer is not None
        and issuer.id != computer.owner_id
        and issuer.role not in ("owner", "admin")
    ):
        raise HTTPException(403, "The key issuer can no longer manage this turtle")
    if computer is None:
        owned = session.exec(
            select(func.count())
            .select_from(Computer)
            .where(Computer.owner_id == owner.id)
        ).one()
        total = session.exec(
            select(func.count())
            .select_from(Computer)
            .where(Computer.org_id == owner.org_id)
        ).one()
        if owned >= config.devices_per_user or total >= config.devices_per_org:
            raise HTTPException(409, "Device quota reached")
        computer = Computer(
            org_id=token.org_id,
            owner_id=owner.id,
            world_id=token.world_id,
            dimension=token.dimension,
            minecraft_id=minecraft_id,
            type=device_type,
            **pose,
        )
        session.add(computer)
        session.flush()
    else:
        computer.minecraft_id = minecraft_id
        session.add(computer)
    if gps_layout is not None:
        from app.models.gps_host import GPSHost

        layout = session.get(GPSHost, computer.id) or GPSHost(
            computer_id=computer.id,
            center_x=gps_layout.center.x,
            center_y=gps_layout.center.y,
            center_z=gps_layout.center.z,
            role=gps_layout.role,
        )
        layout.center_x, layout.center_y, layout.center_z = (
            gps_layout.center.x,
            gps_layout.center.y,
            gps_layout.center.z,
        )
        layout.role = gps_layout.role
        layout.rotation = gps_layout.rotation
        layout.setup_id = gps_setup_id
        session.add(layout)
    secret = secrets.token_urlsafe(32)
    credential = session.get(DeviceCredential, computer.id)
    if credential:
        credential.token_hash, credential.revoked = digest(secret), False
    else:
        credential = DeviceCredential(
            computer_id=computer.id, token_hash=digest(secret)
        )
    session.add(credential)
    session.commit()
    audit(session, "device_enrolled", issuer, computer.id)
    return {
        "device_id": computer.id,
        "credential": secret,
        "world_id": computer.world_id,
        "dimension": computer.dimension,
    }


def observation_limits(computer, limit, count):
    return [
        (("blocks-" + name, identifier), rate, block_upload_burst(rate, burst), count)
        for name, identifier, rate, burst in (
            ("device", computer.id, limit, 10),
            ("user", computer.owner_id, limit * 5, 30),
            ("org", computer.org_id, limit * 20, 60),
        )
    ]


def ingestion_limit(session: Session, computer: Computer, kind: str, count=None):
    config = policy(session)
    if kind == "block":
        limits = observation_limits(computer, config.blocks_per_minute, count or 1)
        if count is None:
            for key, limit, burst, _ in limits:
                rate_limits.consume(key, limit, burst=burst)
        else:
            rate_limits.consume_many(limits)
    elif kind == "log":
        for name, value, limit in [
            ("device", computer.id, 120),
            ("user", computer.owner_id, 600),
            ("org", computer.org_id, 2400),
        ]:
            rate_limits.consume(("logs-" + name, value), limit, burst=min(limit, 30))
    else:
        limit = (
            MANUAL_TELEMETRY_LIMIT
            if computer_manager.manual.active(computer.id)
            else 600
        )
        rate_limits.consume(("telemetry", computer.id), limit, burst=60)
        rate_limits.consume(("telemetry-user", computer.owner_id), limit * 5, burst=120)
        rate_limits.consume(("telemetry-org", computer.org_id), limit * 20, burst=240)


def lock_terrain_writes(session: Session, org_id: int):
    if session.get_bind().dialect.name == "postgresql":
        # Serialize quota checks and terrain writes for the same organisation.
        session.execute(
            text("SELECT pg_advisory_xact_lock(17371, :org_id)"), {"org_id": org_id}
        )
    elif session.get_bind().dialect.name == "sqlite":
        connection = session.connection()
        if not connection.connection.driver_connection.in_transaction:
            # Serialize read/check/write, including revision checks, on SQLite.
            connection.exec_driver_sql("BEGIN IMMEDIATE")


def check_block_quota(session: Session, owner_id: int, org_id: int, *, count: int = 1):
    config = policy(session)
    if config.blocks_per_user:
        owned = session.exec(
            select(func.count()).select_from(Block).where(Block.owner_id == owner_id)
        ).one()
        if owned + count > config.blocks_per_user:
            raise HTTPException(409, "Terrain storage quota reached")
    if config.blocks_per_org:
        total = session.exec(
            select(func.count()).select_from(Block).where(Block.org_id == org_id)
        ).one()
        if total + count > config.blocks_per_org:
            raise HTTPException(409, "Terrain storage quota reached")


async def disconnect_device(computer_id: int):
    socket = computer_manager.get_connection(computer_id)
    if socket:
        with suppress(Exception):
            await socket.send_json({"message": "enrollment_required", "data": {}})
            await socket.close(code=4401, reason="Enrollment required")


async def disconnect_user(user_id: int):
    with Session(get_engine()) as session:
        ids = session.exec(
            select(Computer.id).where(Computer.owner_id == user_id)
        ).all()
    for computer_id in ids:
        await disconnect_device(computer_id)
