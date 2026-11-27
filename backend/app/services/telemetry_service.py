"""Database operations shared by the read-only stream and turtle socket."""
from datetime import datetime, timezone
from sqlalchemy import delete
from sqlmodel import Session, select

from app.core.database import get_engine
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.turtle_logs import TurtleLog

LOG_RETENTION = 1000  # Per computer, not per connection.


def serialize(row) -> dict:
    data = row.model_dump()
    for key, value in data.items():
        if isinstance(value, datetime):
            data[key] = value.replace(tzinfo=timezone.utc).isoformat()
    return data


def recent_logs(session: Session, computer_id: int | None = None, limit: int = 200):
    query = select(TurtleLog)
    if computer_id is not None:
        query = query.where(TurtleLog.computer_id == computer_id)
    rows = session.exec(query.order_by(TurtleLog.id.desc()).limit(limit)).all()
    return [serialize(row) for row in reversed(rows)]


def snapshot() -> dict:
    with Session(get_engine()) as session:
        return {
            "computers": [serialize(row) for row in session.exec(select(Computer)).all()],
            "blocks": [serialize(row) for row in session.exec(select(Block)).all()],
            "logs": recent_logs(session),
        }


def append_log(computer_id: int, level: str, message: str) -> dict:
    with Session(get_engine()) as session:
        entry = TurtleLog(computer_id=computer_id, level=level, message=message)
        session.add(entry)
        session.flush()
        # Keep the newest N entries even if this turtle reconnects repeatedly.
        stale_ids = select(TurtleLog.id).where(
            TurtleLog.computer_id == computer_id
        ).order_by(TurtleLog.id.desc()).offset(LOG_RETENTION)
        session.exec(delete(TurtleLog).where(TurtleLog.id.in_(stale_ids)))
        session.commit()
        session.refresh(entry)
        return serialize(entry)
