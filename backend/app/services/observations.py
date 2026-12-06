"""Scoped, transactional observation batches shared by the socket and explorer."""

from fastapi import HTTPException
from sqlalchemy import tuple_
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlmodel import Session, select

from app.core.security import policy
from app.models.blocks import Block, new_state_revision
from app.models.computers import Computer
from app.schemas.block import FACINGS, BlockCreate
from app.services.device_service import check_block_quota, lock_terrain_writes
from app.services.block_properties import remaining_manual


def store_observations(
    session: Session,
    computer: Computer,
    observations: list[BlockCreate],
    *,
    fill_only: bool = False,
    skip_occupied: bool = False,
) -> list[Block]:
    if not observations:
        return []
    policy(session)  # Initialize defaults before taking the write lock.
    lock_terrain_writes(session, computer.org_id)
    owned = {
        key: getattr(computer, key)
        for key in ("org_id", "owner_id", "world_id", "dimension")
    }
    rows = {(row.x, row.y, row.z): row for row in observations}
    occupied = set(
        session.exec(
            select(Computer.x, Computer.y, Computer.z)
            .filter_by(**owned)
            .where(tuple_(Computer.x, Computer.y, Computer.z).in_(list(rows)))
        ).all()
    )
    if occupied and not skip_occupied:
        raise HTTPException(409, "A computer occupies these block coordinates")
    for cell in occupied:
        del rows[cell]
    if not rows:
        return []
    previous = {
        (row.x, row.y, row.z): (row.name, row.direction, row.state, row.manual_state)
        for row in session.exec(
            select(Block.x, Block.y, Block.z, Block.name, Block.direction, Block.state, Block.manual_state)
            .filter_by(**owned)
            .where(tuple_(Block.x, Block.y, Block.z).in_(list(rows)))
        )
    }
    missing = len(rows.keys() - previous.keys())
    if missing:
        check_block_quota(session, computer.owner_id, computer.org_id, count=missing)
    changed = []
    for cell, row in rows.items():
        old = previous.get(cell)
        if old and fill_only:
            continue
        direction, state = row.direction, row.state
        manual = remaining_manual(
            old[3] if old else None,
            name=row.name,
            replaced=bool(old and old[0] != row.name),
            observed=row.state,
        )
        if state is not None:
            facing = state.get("facing")
            if facing in FACINGS:
                direction = facing
        elif old and old[0] == row.name:
            # A scanner or older controller cannot confirm properties. Keep a
            # same-name inspection unless new facing information contradicts it.
            if direction is None or direction == old[1]:
                direction, state = old[1], old[2]
        if old != (row.name, direction, state, manual):
            changed.append(
                {
                    **owned,
                    "x": row.x,
                    "y": row.y,
                    "z": row.z,
                    "name": row.name,
                    "direction": direction,
                    "state": state,
                    "manual_state": manual,
                    "state_revision": new_state_revision(),
                }
            )
    if not changed:
        return []
    insert = (
        postgres_insert
        if session.get_bind().dialect.name == "postgresql"
        else sqlite_insert
    )
    statement = insert(Block).values(changed)
    keys = (*owned, "x", "y", "z")
    if fill_only:
        statement = statement.on_conflict_do_nothing(index_elements=keys)
    else:
        statement = statement.on_conflict_do_update(
            index_elements=keys,
            set_={
                "name": statement.excluded.name,
                "direction": statement.excluded.direction,
                "state": statement.excluded.state,
                "manual_state": statement.excluded.manual_state,
                # INSERT ... ON CONFLICT does not apply Column.onupdate.
                "state_revision": statement.excluded.state_revision,
            },
        )
    return list(session.exec(
        statement.returning(Block).execution_options(populate_existing=True)
    ).scalars())
