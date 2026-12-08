"""Scoped region policy and bounded, server-authoritative gap selection."""

from itertools import product

from fastapi import HTTPException
from sqlmodel import Session

from app.models.auth import ServerPolicy
from app.models.exploration import ExplorationRegion
from app.schemas.exploration_region import (
    REGION_ADAPTER,
    ExplorationBounds,
    ExplorationRegionData,
)
from app.schemas.mining_region import Cell, MiningRunRegion
from app.services.exploration_planner import adjacent

SCOPE_KEYS = ("org_id", "owner_id", "world_id", "dimension")
# A scanner obstacle can indicate a floor before its block ID is uploaded.
NOT_GROUND = {None, "air", "computer", "minecraft:water", "minecraft:lava"}


def load_region(session, computer):
    stored = session.get(ExplorationRegion, computer.id)
    if stored is None:
        return None
    if any(getattr(stored, key) != getattr(computer, key) for key in SCOPE_KEYS):
        raise HTTPException(409, "Exploration region ownership/world changed")
    return REGION_ADAPTER.validate_json(stored.region_json)


def serialize_region(session: Session, region: ExplorationRegionData | None) -> str | None:
    if isinstance(region, ExplorationBounds):
        settings = session.get(ServerPolicy, 1)
        limit = settings.exploration_cube_cells if settings else 0
        if limit and any(box.volume > limit for box in region.boxes):
            raise HTTPException(
                422, f"Pathfinding cubes may contain at most {limit:,} blocks each"
            )
    return region.model_dump_json(exclude_none=True) if region is not None else None


def geo_coverage(region: ExplorationRegionData, center: Cell, radius: int) -> bytes:
    """Clip a scan's small local grid without expanding the authored region."""
    side = radius * 2 + 1
    mask = bytearray((side**3 + 7) // 8)
    axes = (range(value - radius, value + radius + 1) for value in center)
    for index, cell in enumerate(product(*axes)):
        if region.contains(cell):
            mask[index // 8] |= 1 << (index % 8)
    return bytes(mask)


def scan_targets(world, cell, region):
    """Only selected unknown neighbors are scan targets, never transit terrain.

    A known-air cell immediately outside a gap may be used as an entry vantage.
    This is travel to the region, not permission to search outside it.
    """
    return [
        other for other in adjacent(cell)
        if region.contains(other) and world.get(other) is None
    ]


def terrain_scan_targets(world, cell, region, home):
    """Inspect a walkable frontier and the headroom/floor of one-block steps."""
    x, y, z = cell
    if y == -64:
        return []
    below = (x, y - 1, z)
    above = (x, y + 1, z)
    sides = [other for other in adjacent(cell) if other[1] == y]

    def ground(position):
        return world.get(position) not in NOT_GROUND

    def unknown(position):
        return region.contains(position) and world.get(position) is None

    floor = world.get(below)
    if floor not in NOT_GROUND:
        targets = [side for side in sides if unknown(side)]
        if unknown(above) and any(
            region.contains((sx, y + 1, sz))
            and ground((sx, y, sz))
            and world.get((sx, y + 1, sz)) in (None, "air")
            for sx, _, sz in sides
        ):
            targets.append(above)
        return targets
    # A raised vantage only inspects cells directly above a known step.
    if floor == "air" and y > -63 and ground((x, y - 2, z)):
        return [side for side in sides if unknown(side) and ground((side[0], y - 1, side[2]))]
    if floor is not None or not region.contains(below):
        return []
    if cell == home or any(ground((sx, y - 1, sz)) for sx, _, sz in sides):
        return [below]
    # Probe one step below an adjacent ledge, without chasing a long drop.
    if y < 319 and world.get(above) == "air" and any(
        ground((sx, y, sz)) and world.get((sx, y + 1, sz)) == "air"
        for sx, _, sz in sides
    ):
        return [below]
    return []


def fill_gap(world, data):
    """6-connected void / 26-touching solid enclosure, with no blind entry.

    Air is traversed for leak detection but never selected. Thus observed air
    cannot falsely seal an open gap. Reaching the explicit box boundary rejects
    the whole selection rather than silently clipping an unclosed component.
    """
    lower = tuple(getattr(data.lower, axis) for axis in ("x", "y", "z"))
    upper = tuple(getattr(data.upper, axis) for axis in ("x", "y", "z"))
    seed = tuple(getattr(data.seed, axis) for axis in ("x", "y", "z"))
    if world.get(seed) is not None:
        raise HTTPException(422, "Fill seed must be unknown, not mapped terrain or known air")
    boundary_axes = (0, 2) if data.layer_only else (0, 1, 2)
    queue, seen, unknown = [seed], {seed}, []
    for index, cell in enumerate(queue):
        if index % 64 == 0:
            world.budget()
        if any(cell[axis] in (lower[axis], upper[axis]) for axis in boundary_axes):
            raise HTTPException(422, "Gap is not enclosed inside the fill bounds")
        if world.get(cell) is None:
            unknown.append(cell)
        for other in adjacent(cell):
            if data.layer_only and other[1] != seed[1]:
                continue
            if other not in seen and world.get(other) in (None, "air", "computer"):
                seen.add(other)
                queue.append(other)
    intervals = []
    for x, y, z in sorted(unknown, key=lambda cell: (cell[1], cell[2], cell[0])):
        if intervals and intervals[-1]["y"] == y and intervals[-1]["z"] == z and intervals[-1]["max_x"] == x - 1:
            intervals[-1]["max_x"] = x
        else:
            intervals.append(dict(y=y, z=z, min_x=x, max_x=x))
    return MiningRunRegion(runs=intervals)
