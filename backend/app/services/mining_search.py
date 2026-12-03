"""Search the scoped terrain map without treating absent observations as air."""

from collections.abc import Set
from hashlib import sha256
from json import dumps

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, tuple_
from sqlmodel import Session, select

from app.models.blocks import Block
from app.schemas.mining import Cell, MineBlock, MinePoint, MineSelection
from app.schemas.mining_search import (
    MAX_SEARCH_PAGE_SIZE,
    SearchCandidatePage,
    SearchSelection,
    SearchSurvey,
    SearchVein,
)
from app.services.access import Scope
from app.services.exploration_planner import adjacent
from app.services.mining import NEVER_DIG
from app.services.terrain import visibility_key


def _latest_observations(
    scope: Scope, selection: SearchSelection, after: MinePoint | None = None
):
    axes = Block.x, Block.y, Block.z
    chunks = [
        and_(Block.x.between(x0, x1), Block.z.between(z0, z1))
        for x0, x1, z0, z1 in (chunk.bounds() for chunk in selection.chunks)
    ]
    latest_ids = (
        scope.query(Block, kind="map")
        .with_only_columns(func.max(Block.id))
        .where(Block.y.between(selection.min_y, selection.max_y), or_(*chunks))
        .group_by(*axes)
    )
    if after is not None:
        latest_ids = latest_ids.where(tuple_(*axes) > tuple_(*after.cell()))
    # Select the latest visible row at each cell before testing ore types. This
    # matches map snapshots and prevents resurfacing a superseded ore report.
    return select(*axes, Block.name).where(Block.id.in_(latest_ids))


def query_search_candidates(
    session: Session,
    scope: Scope,
    selection: SearchSelection,
    *,
    limit: int = MAX_SEARCH_PAGE_SIZE,
    after: MinePoint | None = None,
) -> SearchCandidatePage:
    """Read one page of exact ore candidates from the current map."""
    if type(limit) is not int or not 1 <= limit <= MAX_SEARCH_PAGE_SIZE:
        raise ValueError(
            f"Search page size must be between 1 and {MAX_SEARCH_PAGE_SIZE}"
        )
    rows = session.exec(
        _latest_observations(scope, selection, after)
        .where(Block.name.in_(selection.ore_types), Block.name.not_in(NEVER_DIG))
        .order_by(Block.x, Block.y, Block.z)
        .limit(limit + 1)
    ).all()
    blocks = tuple(
        MineBlock(x=x, y=y, z=z, block_type=name) for x, y, z, name in rows[:limit]
    )
    next_after = (
        MinePoint(x=blocks[-1].x, y=blocks[-1].y, z=blocks[-1].z)
        if len(rows) > limit
        else None
    )
    return SearchCandidatePage(blocks, next_after)


def _vein_cells(ore_by_cell: dict[Cell, str]):
    # The snapshot is owned by the caller here. Consume it while walking each
    # same-type component; diagonal contact and other ore IDs do not connect.
    for origin in sorted(ore_by_cell):
        if origin not in ore_by_cell:
            continue
        block_type = ore_by_cell.pop(origin)
        cells = [origin]
        for cell in cells:
            for neighbor in adjacent(cell):
                if ore_by_cell.get(neighbor) == block_type:
                    ore_by_cell.pop(neighbor)
                    cells.append(neighbor)
        yield block_type, sorted(cells)


def _snapshot(session: Session, scope: Scope, selection: SearchSelection):
    ore_types = set(selection.ore_types) - NEVER_DIG
    observed = 0
    ore_by_cell: dict[Cell, str] = {}
    for x, y, z, name in session.exec(
        _latest_observations(scope, selection).execution_options(yield_per=256)
    ):
        observed += 1
        if name in ore_types:
            ore_by_cell[x, y, z] = name
    return observed, ore_by_cell


def survey_search(
    session: Session, scope: Scope, selection: SearchSelection
) -> SearchSurvey:
    """Group across pages from one bounded observation snapshot."""
    observed, ore_by_cell = _snapshot(session, scope, selection)
    veins = tuple(
        SearchVein(
            block_type,
            tuple(MineBlock(x=x, y=y, z=z, block_type=block_type) for x, y, z in cells),
        )
        for block_type, cells in _vein_cells(ore_by_cell)
    )
    return SearchSurvey(selection.volume, observed, veins)


def search_page(
    session: Session,
    scope: Scope,
    selection: SearchSelection,
    page: int,
    revision: str | None = None,
):
    """Return at most 256 coordinates, while grouping across the whole footprint."""
    if page > 0 and revision is None:
        raise HTTPException(422, "Search revision is required after the first page")
    observed, ore_by_cell = _snapshot(session, scope, selection)
    # The visible ore coordinates and types determine component and page order.
    # Use the same snapshot for both the token and the page; no durable cursor
    # state is needed. Bump the version if the grouping or page order changes.
    survey_key = (
        1,
        scope.user.org_id,
        scope.user.id,
        scope.world_id,
        scope.dimension,
        visibility_key(scope),
        sorted(selection.chunk_keys),
        selection.min_y,
        selection.max_y,
        sorted(set(selection.ore_types)),
        observed,
        sorted(ore_by_cell.items()),
    )
    current_revision = sha256(
        dumps(survey_key, separators=(",", ":")).encode()
    ).hexdigest()
    if revision is not None and revision != current_revision:
        raise HTTPException(409, "Search survey changed; restart from the first page")
    status = (
        "ore_observed"
        if ore_by_cell
        else "no_ore_observed"
        if observed
        else "not_surveyed"
    )
    response = {
        "volume": selection.volume,
        "observed_cells": observed,
        "unobserved_cells": selection.volume - observed,
        "source": "map_observations",
        "revision": current_revision,
        "status": status,
        "veins": [],
        "next_page": None,
    }
    size = MAX_SEARCH_PAGE_SIZE
    current_page, used = 0, 0
    for block_type, cells in _vein_cells(ore_by_cell):
        fragment_count = (len(cells) + size - 1) // size
        for index, offset in enumerate(range(0, len(cells), size), start=1):
            fragment = cells[offset : offset + size]
            if used + len(fragment) > size:
                current_page, used = current_page + 1, 0
            if current_page > page:
                response["next_page"] = current_page
                return response
            used += len(fragment)
            if current_page == page:
                x, y, z = fragment[0]
                vein = {
                    "anchor": {"x": x, "y": y, "z": z},
                    "block_type": block_type,
                    "blocks": [
                        {"x": x, "y": y, "z": z, "block_type": block_type}
                        for x, y, z in fragment
                    ],
                }
                if fragment_count > 1:
                    x, y, z = cells[0]
                    vein["fragment"] = {
                        "vein_anchor": {"x": x, "y": y, "z": z},
                        "index": index,
                        "count": fragment_count,
                    }
                response["veins"].append(vein)
    return response


def select_search_targets(
    survey: SearchSurvey, targets: tuple[MineBlock, ...], *, permitted_types: Set[str]
) -> MineSelection:
    """Freeze exact, explicitly picked, surveyed ores as Mine painted targets."""
    selection = MineSelection(painted=targets)
    if len(selection.painted_types) != len(selection.painted):
        raise ValueError("Duplicate Search targets")
    observed = {
        block.cell(): block.block_type for vein in survey.veins for block in vein.blocks
    }
    for cell, block_type in selection.painted_types.items():
        if observed.get(cell) != block_type:
            raise ValueError(f"Search target at {cell} does not match the survey")
        if block_type in NEVER_DIG or block_type not in permitted_types:
            raise ValueError(f"Unsupported or protected Search block: {block_type}")
    return selection
