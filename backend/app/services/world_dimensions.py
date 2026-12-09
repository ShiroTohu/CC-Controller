"""Dimension discovery using the same visibility rules as the viewport."""

from sqlalchemy.orm import aliased
from sqlmodel import Session, select

from app.models.blocks import Block
from app.models.computers import Computer
from app.models.terrain import TerrainRevision
from app.services.access import Scope, valid_dimension
from app.services.terrain import AIR


def world_dimensions(session: Session, scope: Scope) -> dict[str, bool]:
    # The section index includes visited dimensions, even after their last block
    # is removed, and avoids scanning every block to find the dimension names.
    mapped = (
        scope.query(TerrainRevision, kind="map", all_dimensions=True)
        .with_only_columns(TerrainRevision.dimension)
        .distinct()
        .subquery()
    )
    newer = aliased(Block)
    # In a shared view, a newer visible air observation can hide an older block.
    superseded = (
        scope.query(newer, kind="map", all_dimensions=True)
        .where(
            newer.dimension == Block.dimension,
            newer.x == Block.x,
            newer.y == Block.y,
            newer.z == Block.z,
            newer.id > Block.id,
        )
        .correlate(Block)
        .exists()
    )
    has_blocks = (
        scope.query(Block, kind="map", all_dimensions=True)
        .where(Block.dimension == mapped.c.dimension, Block.name.not_in(AIR), ~superseded)
        .correlate(mapped)
        .exists()
    )
    dimensions = dict(session.execute(select(mapped.c.dimension, has_blocks)).all())
    turtles = (
        scope.query(Computer, all_dimensions=True)
        .with_only_columns(Computer.dimension)
        .where(Computer.type == "turtle")
        .distinct()
    )
    dimensions.update(dict.fromkeys(session.execute(turtles).scalars(), True))
    return {
        dimension: available
        for dimension, available in sorted(dimensions.items())
        if valid_dimension(dimension)
    }
