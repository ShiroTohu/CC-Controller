"""One scoped observation writer for the socket and server-led explorer."""

from fastapi import HTTPException
from sqlmodel import Session, select
from app.models.blocks import Block
from app.models.computers import Computer
from app.schemas.block import BlockCreate
from app.services.device_service import check_block_quota


def store_observation(
    session: Session, computer: Computer, data: dict, *, fill_only: bool = False
) -> Block | None:
    values = BlockCreate.model_validate(data).model_dump()
    owned = {
        key: getattr(computer, key)
        for key in ("org_id", "owner_id", "world_id", "dimension")
    }
    coordinates = {**owned, **{key: values[key] for key in ("x", "y", "z")}}
    if session.exec(select(Computer).filter_by(**coordinates)).first():
        raise HTTPException(409, "A computer occupies these block coordinates")
    row = session.exec(select(Block).filter_by(**coordinates)).first()
    if row:
        if fill_only:
            return None
        for key, value in values.items():
            setattr(row, key, value)
    else:
        check_block_quota(session, computer.owner_id, computer.org_id)
        row = Block(**values, **owned)
    session.add(row)
    session.flush()
    return row
