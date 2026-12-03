"""Search the scoped terrain map without treating absent observations as air."""

from collections.abc import Set
from hashlib import sha256
from json import dumps

from fastapi import HTTPException
from sqlalchemy import JSON, Integer, and_, bindparam, column, func, or_, tuple_
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import aliased
from sqlmodel import Session, select

from app.models.blocks import Block
from app.schemas.mining import Cell, MineBlock, MinePoint, MineSelection
from app.schemas.mining_search import (
    MAX_SEARCH_PAGE_SIZE,
    SearchCandidatePage,
    SearchPage,
    SearchPageVein,
    SearchSelection,
    SearchSurvey,
    SearchVein,
    SearchVeinFragment,
)
from app.services.access import Scope
from app.services.exploration_planner import adjacent
from app.services.mining import NEVER_DIG, latest_mining_observations
from app.services.terrain import visibility_key


def _run_rows(session: Session, selection: SearchSelection):
    fields = ("y", "z", "min_x", "max_x")
    payload = [run.model_dump() for run in selection.runs]
    # Bind the whole validated region as one value. Both databases work from
    # one statement snapshot regardless of how many intervals are selected.
    if session.get_bind().dialect.name == "postgresql":
        return (
            func.jsonb_to_recordset(bindparam("mining_runs", payload, type_=JSONB))
            .table_valued(*(column(field, Integer) for field in fields))
            .render_derived(name="mining_region", with_types=True)
        )
    rows = func.json_each(bindparam("mining_runs", payload, type_=JSON)).table_valued(
        "value"
    )
    return select(
        *(
            func.json_extract(rows.c.value, f"$.{field}").label(field)
            for field in fields
        )
    ).subquery("mining_region")


def _search_observations(
    session: Session,
    scope: Scope,
    selection: SearchSelection,
    after: MinePoint | None = None,
):
    scoped = scope.query(Block, kind="map")
    if after is not None:
        scoped = scoped.where(tuple_(Block.x, Block.y, Block.z) > tuple_(*after.cell()))
    if selection.runs is not None:
        runs = _run_rows(session, selection)
        visible = aliased(Block, scoped.subquery())
        # Keep runs on the outer side so SQLite can seek indexed block rows
        # per interval, rather than scan the JSON list for every scoped block.
        # A run with no match contributes only NULL, which cannot match an ID.
        matches = select(visible).outerjoin_from(
            runs,
            visible,
            and_(
                visible.y == runs.c.y,
                visible.z == runs.c.z,
                visible.x.between(runs.c.min_x, runs.c.max_x),
            ),
        )
        return latest_mining_observations(matches, visible)
    chunks = [
        and_(Block.x.between(x0, x1), Block.z.between(z0, z1))
        for x0, x1, z0, z1 in (chunk.bounds() for chunk in selection.chunks)
    ]
    return latest_mining_observations(
        scoped.where(Block.y.between(selection.min_y, selection.max_y), or_(*chunks))
    )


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
        _search_observations(session, scope, selection, after)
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
        _search_observations(session, scope, selection).execution_options(yield_per=256)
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
) -> SearchPage:
    """Return at most 256 coordinates, while grouping across the whole footprint."""
    if page > 0 and revision is None:
        raise HTTPException(422, "Search revision is required after the first page")
    observed, ore_by_cell = _snapshot(session, scope, selection)
    # The visible ore coordinates and types determine component and page order.
    # Use the same snapshot for both the token and the page; no durable cursor
    # state is needed. Bump the version if the grouping or page order changes.
    geometry = (
        ("runs", tuple(selection.run_region.intervals()))
        if selection.run_region is not None
        else (sorted(selection.chunk_keys), selection.min_y, selection.max_y)
    )
    survey_key = (
        1,
        scope.user.org_id,
        scope.user.id,
        scope.world_id,
        scope.dimension,
        visibility_key(scope),
        *geometry,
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
    response = SearchPage(
        volume=selection.volume,
        observed_cells=observed,
        unobserved_cells=selection.volume - observed,
        revision=current_revision,
        status=status,
    )
    size = MAX_SEARCH_PAGE_SIZE
    current_page, used = 0, 0
    for block_type, cells in _vein_cells(ore_by_cell):
        fragment_count = (len(cells) + size - 1) // size
        for index, offset in enumerate(range(0, len(cells), size), start=1):
            fragment = cells[offset : offset + size]
            if used + len(fragment) > size:
                current_page, used = current_page + 1, 0
            if current_page > page:
                response.next_page = current_page
                return response
            used += len(fragment)
            if current_page == page:
                blocks = tuple(
                    MineBlock(x=x, y=y, z=z, block_type=block_type)
                    for x, y, z in fragment
                )
                x, y, z = fragment[0]
                metadata = None
                if fragment_count > 1:
                    vx, vy, vz = cells[0]
                    metadata = SearchVeinFragment(
                        vein_anchor=MinePoint(x=vx, y=vy, z=vz),
                        index=index,
                        count=fragment_count,
                    )
                response.veins.append(
                    SearchPageVein(
                        anchor=MinePoint(x=x, y=y, z=z),
                        block_type=block_type,
                        blocks=blocks,
                        fragment=metadata,
                    )
                )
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
