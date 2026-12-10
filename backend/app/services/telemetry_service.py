"""Database operations shared by the read-only stream and turtle socket."""

from datetime import datetime, timezone
from sqlalchemy import delete
from sqlmodel import Session, select

from app.core.database import get_engine
from app.core.observability import observed
from app.models.computers import Computer
from app.models.gps_host import GPSHost, GPSSetup
from app.models.exploration import ExplorationJob
from app.models.turtle_logs import TurtleLog
from app.services.access import Scope
from app.websockets.manager import computer_manager

LOG_RETENTION = 1000  # Per computer, not per connection.


def serialize(row) -> dict:
    data = row.model_dump()
    for key, value in data.items():
        if isinstance(value, datetime):
            data[key] = value.replace(tzinfo=timezone.utc).isoformat()
    return data


def serialize_computer(session, computer):
    result = serialize(computer)
    result.pop("label_locked", None)
    result.update(computer_manager.program_info(computer.id))
    result.update(computer_manager.filesystem_info(computer.id))
    result.update(computer_manager.game_time_info(computer.id))
    if computer.type == "turtle":
        result.update(computer_manager.turtle_items(computer.id))
        result["geo_scan_control"] = computer_manager.stationary_scan.supports_full(computer.id)
        result["geo_scan_in_manual"] = computer_manager.stationary_scan.supports_manual_control(
            computer.id
        )
    if computer.type == "gps":
        layout = session.get(GPSHost, computer.id)
        if layout:
            result["gps_center"] = {
                "x": layout.center_x,
                "y": layout.center_y,
                "z": layout.center_z,
            }
            result["gps_role"] = layout.role
            result["gps_rotation"] = layout.rotation
            result["gps_setup_id"] = layout.setup_id
            setup = session.get(GPSSetup, layout.setup_id) if layout.setup_id else None
            if setup:
                result["gps_revision"] = setup.revision
                result["gps_applied_revision"] = layout.revision
                result["gps_pending"] = setup.revision != layout.revision
    job = session.get(ExplorationJob, computer.id)
    if job:
        result["exploration_status"] = job.status
        result["exploration_reason"] = job.reason
    return result


def recent_logs(
    session: Session,
    computer_id: int | None = None,
    limit: int = 200,
    *,
    scope: Scope | None = None,
):
    query = select(TurtleLog)
    if scope is not None:
        visible = scope.query(Computer).with_only_columns(Computer.id)
        query = query.where(TurtleLog.computer_id.in_(visible))
    if computer_id is not None:
        query = query.where(TurtleLog.computer_id == computer_id)
    rows = session.exec(query.order_by(TurtleLog.id.desc()).limit(limit)).all()
    return [serialize_log(session, row) for row in reversed(rows)]


def serialize_log(session, entry):
    computer = session.get(Computer, entry.computer_id)
    return {
        **serialize(entry),
        **{
            key: getattr(computer, key)
            for key in ("org_id", "owner_id", "world_id", "dimension")
        },
    }


@observed("stream.snapshot")
def snapshot(scope: Scope) -> dict:
    return {**device_snapshot(scope), "blocks": map_snapshot(scope)}


@observed("stream.snapshot.devices")
def device_snapshot(scope: Scope) -> dict:
    """Small initial payload; never waits for the terrain query."""
    with Session(get_engine()) as session:
        return {
            "computers": [
                serialize_computer(session, row)
                for row in session.exec(scope.query(Computer)).all()
            ],
            "logs": recent_logs(session, scope=scope),
        }


@observed("stream.snapshot.terrain")
def map_snapshot(scope: Scope) -> list[dict]:
    from app.services.block_service import BlockService

    with Session(get_engine()) as session:
        return [serialize(row) for row in BlockService(session, scope).get_all_blocks()]


def append_log(computer_id: int, level: str, message: str) -> dict:
    with Session(get_engine()) as session:
        entry = TurtleLog(computer_id=computer_id, level=level, message=message)
        session.add(entry)
        session.flush()
        # Keep the newest N entries even if this turtle reconnects repeatedly.
        stale_ids = (
            select(TurtleLog.id)
            .where(TurtleLog.computer_id == computer_id)
            .order_by(TurtleLog.id.desc())
            .offset(LOG_RETENTION)
        )
        session.exec(delete(TurtleLog).where(TurtleLog.id.in_(stale_ids)))
        session.commit()
        session.refresh(entry)
        return serialize_log(session, entry)
