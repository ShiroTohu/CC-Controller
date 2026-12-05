from sqlite3 import SQLITE_LIMIT_VARIABLE_NUMBER

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import event

from app.models.auth import Organisation, User, World
from app.models.blocks import Block
from app.schemas.mining import MineBlock, MinePlan
from app.schemas.mining_quarry import MiningChunk
from app.schemas.mining_region import MiningRun
from app.schemas.mining_search import MAX_SEARCH_PAGE_SIZE, SearchSelection
from app.services.access import get_scope
from app.services.mining import matches_mine_target
from app.services.mining_search import (
    query_search_candidates,
    search_page,
    select_search_targets,
    survey_search,
)

IRON = "minecraft:iron_ore"
GOLD = "minecraft:gold_ore"
STONE = "minecraft:stone"
AIR = "minecraft:air"


@pytest.fixture
def scope(session):
    org = Organisation(id=1, name="Search")
    user = User(id=1, org_id=1, username="scout", role="member")
    session.add_all(
        [
            org,
            Organisation(id=2, name="Another organisation"),
            user,
            User(id=2, org_id=1, username="neighbour", role="member"),
            User(id=3, org_id=2, username="outsider", role="member"),
            World(id=1, org_id=1, name="Search"),
            World(id=2, org_id=1, name="Another world"),
            World(id=3, org_id=2, name="Outside world"),
        ]
    )
    session.commit()
    return get_scope(session, user)


def observation(session, cell, name, **scope):
    x, y, z = cell
    fields = dict(org_id=1, world_id=1, owner_id=1, x=x, y=y, z=z, name=name)
    session.add(Block(**(fields | scope)))
    session.flush()


def search_selection(chunks=((-1, 0),), ore_types=(IRON,)):
    return SearchSelection(
        chunks=tuple(MiningChunk(x=x, z=z) for x, z in chunks),
        min_y=-2,
        max_y=-1,
        ore_types=ore_types,
    )


def test_search_distinguishes_no_survey_from_partial_coverage_and_empty_ore(
    session, scope
):
    selection = search_selection()
    empty = survey_search(session, scope, selection)
    assert empty.source == "map_observations"
    assert empty.status == "not_surveyed"
    assert empty.observed_cells == 0
    assert empty.unobserved_cells == empty.volume == 512

    observation(session, (-1, -1, 0), AIR)
    observation(session, (-1, -2, 0), GOLD)
    partial = survey_search(session, scope, selection)
    assert partial.status == "no_ore_observed"
    assert partial.observed_cells == 2
    assert partial.unobserved_cells == 510
    assert not partial.veins


def test_search_scopes_observations_and_uses_latest_visible_type_before_filtering(
    session, scope
):
    selection = search_selection(chunks=((-1, 0), (1, 0)))
    superseded = (-16, -2, 0)
    same_org = (-15, -1, 0)
    observation(session, superseded, IRON)
    observation(session, superseded, AIR, owner_id=2)
    observation(session, same_org, IRON, owner_id=2)
    observation(session, (31, -2, 15), IRON)
    observation(session, (0, -1, 0), IRON)  # gap between selected chunks
    observation(session, (-1, 0, 0), IRON)  # above the Y range
    observation(session, (-1, -3, 0), IRON)  # below the Y range
    observation(session, (-2, -2, 0), IRON, world_id=2)
    observation(session, (-3, -2, 0), IRON, dimension="minecraft:the_nether")
    observation(session, (-4, -2, 0), IRON, org_id=2, owner_id=3, world_id=3)
    private = query_search_candidates(session, scope, selection)
    assert [block.cell() for block in private.candidates] == [superseded, (31, -2, 15)]
    assert survey_search(session, scope, selection).observed_cells == 2

    scope.org.share_map = True
    shared = query_search_candidates(session, scope, selection)
    assert [block.cell() for block in shared.candidates] == [same_org, (31, -2, 15)]
    survey = survey_search(session, scope, selection)
    assert survey.observed_cells == 3
    assert [vein.anchor.cell() for vein in survey.veins] == [same_org, (31, -2, 15)]


def test_candidates_page_by_exact_coordinate_and_veins_cross_pages_and_chunks(
    session, scope
):
    selection = search_selection(chunks=((-1, 0), (0, 0)), ore_types=(IRON, GOLD))
    origin, across_y, across_chunk = (-1, -2, 0), (-1, -1, 0), (0, -1, 0)
    gold = (0, -1, 1)
    diagonal = (1, -1, 1)
    for cell in (diagonal, across_chunk, across_y, origin):
        observation(session, cell, IRON)
    observation(session, gold, GOLD)

    seen = []
    after = None
    for page_index in range(3):
        page = query_search_candidates(session, scope, selection, limit=2, after=after)
        seen.extend(block.cell() for block in page.candidates)
        after = page.next_after
        assert (after is None) == (page_index == 2)
    assert seen == [origin, across_y, across_chunk, gold, diagonal]
    assert survey_search(session, scope, selection).status == "ore_observed"
    veins = survey_search(session, scope, selection).veins
    assert [vein.anchor.cell() for vein in veins] == [origin, gold, diagonal]
    assert [
        (vein.block_type, tuple(block.cell() for block in vein.blocks))
        for vein in veins
    ] == [
        (IRON, (origin, across_y, across_chunk)),
        (GOLD, (gold,)),
        (IRON, (diagonal,)),
    ]


def test_search_requires_explicit_ids_and_bounds_the_candidate_query(session, scope):
    with pytest.raises(ValidationError):
        search_selection(ore_types=())
    with pytest.raises(ValidationError):
        search_selection(ore_types=("minecraft:*",))
    selection = search_selection()
    for limit in (0, MAX_SEARCH_PAGE_SIZE + 1, True):
        with pytest.raises(ValueError, match="Search page size"):
            query_search_candidates(session, scope, selection, limit=limit)


def test_exact_search_reads_one_snapshot_with_scope_order_and_geometry_revision(
    session, scope
):
    scope.org.share_map = True
    runs = tuple(MiningRun(y=-2, z=z, min_x=45, max_x=45) for z in range(96)) + (
        MiningRun(y=-1, z=95, min_x=-1, max_x=45),
    )
    selection = SearchSelection(runs=runs, ore_types=(IRON,))
    first_wire, across_batch, first_sorted = (45, -2, 95), (45, -1, 95), (-1, -1, 95)
    for cell in (first_wire, across_batch, first_sorted, (44, -2, 95), (45, -1, 94)):
        observation(session, cell, IRON)
    observation(session, (0, -1, 95), IRON)
    observation(session, (0, -1, 95), AIR, owner_id=2)
    observation(session, (1, -1, 95), IRON, world_id=2)
    observation(session, (2, -1, 95), IRON, dimension="minecraft:the_nether")
    observation(session, (3, -1, 95), IRON, org_id=2, owner_id=3, world_id=3)
    connection = session.connection()
    sqlite = connection.connection.driver_connection
    previous_limit = sqlite.setlimit(SQLITE_LIMIT_VARIABLE_NUMBER, 300)
    statements = []

    def count_terrain_reads(conn, cursor, statement, parameters, context, executemany):
        if "FROM block" in statement:
            statements.append(statement)

    # This region exceeded the old batch size and has more coordinate binds
    # than SQLite's test limit. Each result must still come from one SELECT.
    event.listen(connection, "before_cursor_execute", count_terrain_reads)
    try:
        page = query_search_candidates(session, scope, selection, limit=2)
        assert [block.cell() for block in page.candidates] == [first_sorted, first_wire]
        assert len(statements) == 1
        tail = query_search_candidates(session, scope, selection, after=page.next_after)
        assert [block.cell() for block in tail.candidates] == [across_batch]
        assert len(statements) == 2
        summary = search_page(session, scope, selection, 0)
        assert len(statements) == 3
    finally:
        event.remove(connection, "before_cursor_execute", count_terrain_reads)
        sqlite.setlimit(SQLITE_LIMIT_VARIABLE_NUMBER, previous_limit)
    assert summary.observed_cells == 4
    assert summary.volume == 143
    assert [[block.cell() for block in vein.blocks] for vein in summary.veins] == [
        [first_sorted],
        [first_wire, across_batch],
    ]
    changed = SearchSelection(runs=runs[1:], ore_types=(IRON,))
    with pytest.raises(HTTPException, match="409: Search survey changed"):
        search_page(session, scope, changed, 1, summary.revision)


def test_search_selection_freezes_exact_ore_targets_and_revalidates_live_type(
    session, scope
):
    selection = search_selection()
    cell = (-1, -1, 0)
    discovered_later = (-1, -2, 0)
    observation(session, cell, IRON)
    old_survey = survey_search(session, scope, selection)
    picked = old_survey.veins[0].blocks
    confirmed = MinePlan(
        selection=select_search_targets(old_survey, picked, permitted_types={IRON})
    )
    observation(session, discovered_later, IRON)
    new_vein = survey_search(session, scope, selection).veins[0].blocks
    assert len(new_vein) == 2
    assert confirmed.target_cells == {cell}
    assert matches_mine_target(confirmed, cell, IRON, permitted_types={IRON, GOLD})
    assert not matches_mine_target(confirmed, cell, GOLD, permitted_types={IRON, GOLD})
    assert not matches_mine_target(
        confirmed, discovered_later, IRON, permitted_types={IRON, GOLD}
    )

    for bad_targets in (
        new_vein,
        picked * 2,
        (MineBlock(x=-1, y=-1, z=0, block_type=GOLD),),
    ):
        with pytest.raises(ValueError):
            select_search_targets(old_survey, bad_targets, permitted_types={IRON, GOLD})
    with pytest.raises(ValueError, match="Unsupported or protected"):
        select_search_targets(old_survey, picked, permitted_types={STONE})
