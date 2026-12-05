from time import time
from uuid import uuid4
from fastapi import HTTPException
from sqlmodel import select
from sqlalchemy import delete
from app.models.gps_host import GPSSetup, GPSSetupKey
from app.models.auth import OneTimeToken, User
from app.schemas.gps import GPSCenter, GPSLayout, GPS_OFFSETS
from app.core.security import digest
from app.models.gps_host import GPSHost
from app.models.computers import Computer
from app.websockets.manager import computer_manager


def setup_hosts(session, setup):
    return session.exec(
        select(Computer, GPSHost)
        .join(GPSHost, GPSHost.computer_id == Computer.id)
        .where(
            GPSHost.setup_id == setup.id,
            Computer.owner_id == setup.owner_id,
            Computer.org_id == setup.org_id,
            Computer.world_id == setup.world_id,
            Computer.dimension == setup.dimension,
            Computer.type == "gps",
        )
    ).all()


def submit_rotation(session, setup, rotation):
    hosts = setup_hosts(session, setup)
    if len(hosts) != 4 or {host.role for _, host in hosts} != set(GPS_OFFSETS):
        raise HTTPException(409, "Connect all four GPS computers first")
    if any(
        not row.online or not computer_manager.get_connection(row.id)
        for row, _ in hosts
    ):
        raise HTTPException(409, "All four GPS computers must be online")
    if any(
        not computer_manager.program_info(row.id)["gps_config_control"]
        for row, _ in hosts
    ):
        raise HTTPException(409, "Update all GPS hosts before changing rotation")
    if any(host.revision != setup.revision for _, host in hosts):
        raise HTTPException(409, "Waiting for the previous rotation to finish applying")
    center = GPSCenter(x=setup.center_x, y=setup.center_y, z=setup.center_z)
    positions = {
        host.computer_id: GPSLayout(
            center=center, role=host.role, rotation=rotation
        ).position()
        for _, host in hosts
    }
    others = session.exec(
        select(Computer).where(
            Computer.org_id == setup.org_id,
            Computer.owner_id == setup.owner_id,
            Computer.world_id == setup.world_id,
            Computer.dimension == setup.dimension,
        )
    ).all()
    occupied = {(row.x, row.y, row.z) for row in others if row.id not in positions}
    if any((p["x"], p["y"], p["z"]) in occupied for p in positions.values()):
        raise HTTPException(409, "A computer already occupies a rotated GPS position")
    # Avoid transient uniqueness conflicts when two roles exchange cells. These
    # temporary coordinates exist only inside this transaction, never on the wire.
    floor = min([row.y for row in others] + [-2048]) - 1
    for index, (row, _) in enumerate(hosts):
        row.y = floor - index
        session.add(row)
    session.flush()
    setup.rotation = rotation
    setup.revision += 1
    session.add(setup)
    for row, host in hosts:
        for axis, value in positions[row.id].items():
            setattr(row, axis, value)
        host.rotation = rotation
        session.add(row)
        session.add(host)
    session.commit()
    return hosts


def desired_config(session, computer_id):
    host = session.get(GPSHost, computer_id)
    setup = session.get(GPSSetup, host.setup_id) if host and host.setup_id else None
    if not setup or setup.revision == 0 or host.revision == setup.revision:
        return None
    layout = GPSLayout(
        center=GPSCenter(x=setup.center_x, y=setup.center_y, z=setup.center_z),
        role=host.role,
        rotation=setup.rotation,
    )
    return {
        "setup_id": setup.id,
        "revision": setup.revision,
        "layout": layout.model_dump(),
        "position": layout.position(),
    }


def acknowledge_config(session, computer_id, setup_id, revision):
    host = session.get(GPSHost, computer_id)
    setup = session.get(GPSSetup, host.setup_id) if host and host.setup_id else None
    if not setup or setup.id != setup_id or setup.revision != revision or revision <= 0:
        raise ValueError("Stale GPS configuration acknowledgement")
    host.revision = revision
    session.add(host)
    session.commit()


def bind_setup_key(session, user, scope, issued, role, rotation, setup_id):
    if setup_id:
        setup = session.get(GPSSetup, setup_id)
        if (
            not setup
            or setup.owner_id != user.id
            or setup.org_id != user.org_id
            or setup.world_id != scope.world_id
            or setup.dimension != scope.dimension
            or setup.expires_at <= time()
        ):
            raise HTTPException(404, "GPS setup not found or expired")
        if setup.rotation != rotation:
            raise HTTPException(
                409, "GPS setup rotation is locked; start a new setup to change it"
            )
    else:
        if role != "center":
            raise HTTPException(409, "Connect the center GPS computer first")
        setup = GPSSetup(
            id=uuid4().hex,
            owner_id=user.id,
            org_id=user.org_id,
            world_id=scope.world_id,
            dimension=scope.dimension,
            rotation=rotation,
            expires_at=time() + 7200,
        )
        session.add(setup)
        session.flush()
    if role != "center" and setup.center_x is None:
        raise HTTPException(409, "Waiting for the center computer coordinates")
    if callable(issued):
        issued = issued()
    session.exec(
        delete(GPSSetupKey).where(
            ~GPSSetupKey.token_hash.in_(select(OneTimeToken.token_hash))
        )
    )
    session.add(
        GPSSetupKey(token_hash=digest(issued["key"]), setup_id=setup.id, role=role)
    )
    session.commit()
    return {**issued, "gps_setup_id": setup.id}


def resolve_setup_key(session, key):
    token = session.get(OneTimeToken, digest(key.strip()))
    if (
        not token
        or token.kind != "enroll"
        or token.used_at is not None
        or token.expires_at <= time()
    ):
        raise HTTPException(400, "Invalid or expired key")
    issuer = session.get(User, token.issuer_id)
    if not issuer or not issuer.enabled or issuer.org_id != token.org_id:
        raise HTTPException(400, "Invalid or expired key")
    binding = session.get(GPSSetupKey, token.token_hash)
    setup = session.get(GPSSetup, binding.setup_id) if binding else None
    if (
        not setup
        or setup.expires_at <= time()
        or setup.owner_id != (token.user_id or token.issuer_id)
        or setup.org_id != token.org_id
        or setup.world_id != token.world_id
        or setup.dimension != token.dimension
    ):
        raise HTTPException(400, "Invalid or expired GPS setup key")
    center = (
        None
        if setup.center_x is None
        else GPSCenter(x=setup.center_x, y=setup.center_y, z=setup.center_z)
    )
    return setup, binding, center


def enrollment_layout(session, key, pose):
    setup, binding, center = resolve_setup_key(session, key)
    if binding.role == "center":
        candidate = GPSCenter(x=pose.x, y=pose.y, z=pose.z)
        if center and center != candidate:
            raise HTTPException(409, "The GPS center is already configured")
        center = candidate
        for role in GPS_OFFSETS:
            GPSLayout(center=center, role=role, rotation=setup.rotation)
        setup.center_x, setup.center_y, setup.center_z = center.x, center.y, center.z
        session.add(setup)
    if center is None:
        raise HTTPException(409, "Connect the center GPS computer first")
    layout = GPSLayout(center=center, role=binding.role, rotation=setup.rotation)
    if any(getattr(pose, axis) != value for axis, value in layout.position().items()):
        raise HTTPException(422, "GPS position does not match its setup role")
    return setup.id, layout
