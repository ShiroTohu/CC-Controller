"""One access policy shared by REST snapshots and live events."""

import re
from dataclasses import dataclass
from fastapi import Depends, HTTPException
from typing import Annotated
from sqlmodel import Session, select
from app.models.auth import Organisation, User, World
from app.core.database import SessionDep
from app.core.security import CurrentUser


@dataclass
class Scope:
    user: User
    org: Organisation
    world_id: int
    dimension: str

    def owned(self):
        return {
            "org_id": self.user.org_id,
            "owner_id": self.user.id,
            "world_id": self.world_id,
            "dimension": self.dimension,
        }

    def query(self, model, *, kind="turtle", owned=False, all_dimensions=False):
        query = select(model).where(
            model.org_id == self.user.org_id,
            model.world_id == self.world_id,
        )
        if not all_dimensions:
            query = query.where(model.dimension == self.dimension)
        shared = self.org.share_map if kind == "map" else self.org.share_turtles
        if owned or (self.user.role not in ("owner", "admin") and not shared):
            query = query.where(model.owner_id == self.user.id)
        return query

    def allows(self, data: dict, kind: str):
        if (
            data.get("org_id") != self.user.org_id
            or data.get("world_id") != self.world_id
            or data.get("dimension") != self.dimension
        ):
            return False
        shared = self.org.share_map if kind == "block" else self.org.share_turtles
        return (
            data.get("owner_id") == self.user.id
            or self.user.role in ("owner", "admin")
            or shared
        )


def valid_dimension(dimension: str) -> bool:
    return len(dimension) <= 100 and re.fullmatch(r"[a-z0-9_.-]+:[a-z0-9_/.-]+", dimension) is not None


def get_scope(
    session: Session,
    user: User,
    world_id: int | None = None,
    dimension: str = "minecraft:overworld",
) -> Scope:
    if not valid_dimension(dimension):
        raise HTTPException(422, "Invalid dimension")
    org = session.get(Organisation, user.org_id)
    world = (
        session.get(World, world_id)
        if world_id is not None
        else session.exec(
            select(World).where(World.org_id == user.org_id).order_by(World.id)
        ).first()
    )
    if org is None or world is None or world.org_id != user.org_id:
        raise HTTPException(404, "World not found")
    return Scope(user, org, world.id, dimension)


def can_manage_device(user: User, computer):
    if computer is None or computer.org_id != user.org_id:
        raise HTTPException(404, "Turtle not found")
    if computer.owner_id != user.id and user.role not in ("owner", "admin"):
        raise HTTPException(403, "Turtle owner or organisation administrator required")


def request_scope(
    user: CurrentUser,
    session: SessionDep,
    world_id: int | None = None,
    dimension: str = "minecraft:overworld",
):
    return get_scope(session, user, world_id, dimension)


RequestScope = Annotated[Scope, Depends(request_scope)]
