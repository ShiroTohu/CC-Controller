import pytest
from pydantic import ValidationError
from sqlmodel import create_engine

from app.core.migrations import (
    migrate_mine_job_access,
    migrate_mine_job_kind,
    migrate_mine_protocol_identity,
)
from app.schemas.mining_quarry import (
    MAX_QUARRY_CELLS,
    MiningChunk,
    QuarryPlan,
    QuarryProgress,
)
from app.schemas.mining_region import MiningRun
from app.services.mine_planner import key, routes
from app.services.mining_quarry import (
    QUARRY_SURVEY_CELLS,
    QUARRY_TYPE_POLICY_NOTICE,
    matches_quarry_target,
    trim_quarry_survey,
)


def quarry(chunks, *, min_y=-2, max_y=-1, **fields):
    return QuarryPlan(
        chunks=tuple(MiningChunk(x=x, z=z) for x, z in chunks),
        min_y=min_y,
        max_y=max_y,
        **fields,
    )


def test_quarry_sweeps_actual_negative_chunks_top_down_and_preserves_holes():
    ring = [(x, z) for x in range(-2, 1) for z in range(-2, 1) if (x, z) != (-1, -1)]
    plan = quarry(ring)
    cells = list(plan.cells())
    assert cells == list(quarry(reversed(ring)).cells())
    assert len(cells) == len(set(cells)) == plan.volume == 4096
    assert cells[:2] == [(-32, -1, -32), (-32, -1, -31)]
    assert cells[2048] == (-32, -2, -32)
    assert cells[-1] == (15, -2, 15)
    assert all(plan.cell_at(index) == cell for index, cell in enumerate(cells))
    assert plan.cell_at(len(cells)) is None
    assert all(plan.contains(cell) for cell in cells)
    assert not plan.contains((-16, -1, -1))
    assert not plan.contains((-32, 0, -32))
    assert not plan.contains((-33, -1, -32))


def test_quarry_checks_volume_before_connectivity_or_cell_traversal():
    plan = quarry([(0, 0), (1, 0), (2, 0), (3, 0)], min_y=-64, max_y=-1)
    assert plan.volume == MAX_QUARRY_CELLS
    # These chunks are disconnected, but the oversized volume is rejected first.
    with pytest.raises(ValidationError, match="exceeds 65536 cells"):
        quarry([(0, 0), (2, 0), (4, 0), (6, 0)], min_y=-64, max_y=0)


def test_exact_quarry_cursor_rotates_only_actual_top_layer_and_survives_reload():
    runs = (
        MiningRun(y=-64, z=-2, min_x=-5, max_x=-5),
        MiningRun(y=-2, z=-3, min_x=-3, max_x=-1),
        MiningRun(y=-2, z=-3, min_x=10, max_x=10),
        MiningRun(y=-2, z=-2, min_x=-5, max_x=-4),
    )
    exact = QuarryPlan.model_validate_json(QuarryPlan(runs=runs).model_dump_json())
    canonical = [
        (-3, -2, -3),
        (-2, -2, -3),
        (-1, -2, -3),
        (10, -2, -3),
        (-5, -2, -2),
        (-4, -2, -2),
        (-5, -64, -2),
    ]
    assert list(exact.cells()) == canonical
    assert [exact.cell_at(index) for index in range(len(canonical))] == canonical
    entry = exact.top_offset((-5, -2, -2))
    assert entry == 4
    assert exact.top_offset((-5, -64, -2)) is None
    assert exact.top_offset((-4, -2, -3)) is None
    assert [
        QuarryProgress(clear=index, start_offset=entry).next_cell(exact)
        for index in range(len(canonical) + 1)
    ] == canonical[4:6] + canonical[:4] + canonical[6:] + [None]
    legacy = QuarryPlan.model_validate_json(
        '{"chunks":[{"x":-1,"z":-1}],"min_y":-2,"max_y":-1}'
    )
    assert QuarryProgress(clear=257, start_offset=4).next_cell(legacy) == (-16, -2, -11)


def test_exact_quarry_intersection_handles_negative_chunks_and_gaps():
    exact = QuarryPlan(
        runs=(
            MiningRun(y=-2, z=-16, min_x=-18, max_x=-17),
            MiningRun(y=-2, z=-16, min_x=0, max_x=0),
        )
    )
    gap = quarry([(-1, -1)])
    overlapping = quarry([(-2, -1)])
    assert not exact.overlaps(gap) and not gap.overlaps(exact)
    assert exact.overlaps(overlapping) and overlapping.overlaps(exact)
    assert not exact.overlaps(quarry([(-2, -1)], min_y=-3, max_y=-3))
    assert not exact.overlaps(
        QuarryPlan(runs=(MiningRun(y=-2, z=-16, min_x=-16, max_x=-1),))
    )
    assert exact.overlaps(
        QuarryPlan(runs=(MiningRun(y=-2, z=-16, min_x=-17, max_x=-1),))
    )


@pytest.mark.parametrize(
    ("chunks", "fields", "error"),
    [
        ([], {}, "at least 1"),
        ([(0, 0), (0, 0)], {}, "Duplicate"),
        ([(0, 0), (1, 1)], {}, "connected"),
        ([(0, 0)], {"min_y": 0, "max_y": -1}, "Minimum Y"),
        ([(1_875_000, 0)], {}, "less than or equal"),
    ],
)
def test_quarry_rejects_invalid_footprints_and_y(chunks, fields, error):
    with pytest.raises(ValidationError, match=error):
        quarry(chunks, **fields)


def test_quarry_job_policy_is_below_geometry_and_hard_protections():
    stone = "minecraft:stone"
    ore = "minecraft:deepslate_gold_ore"
    additional = "example:stone"
    falling = "minecraft:sand"
    chest = "minecraft:chest"
    never_dig = {"minecraft:bedrock", "minecraft:water", "minecraft:air"}
    plan = quarry(
        [(-1, 0)],
        block_policy={
            "include": [ore, additional, chest, *never_dig],
            "exclude": [ore],
        },
    )

    def matches(block_type, cell=(-1, -1, 0)):
        return matches_quarry_target(
            plan,
            cell,
            block_type,
            permitted_types={stone, ore, additional, falling, *never_dig},
            protected_cells={(-2, -1, 0)},
        )

    assert matches(stone)
    assert matches(additional)
    assert not any(matches(name) for name in {ore, falling, chest, *never_dig})
    assert not matches(stone, (-2, -1, 0))
    assert not matches(stone, (0, -1, 0))
    assert "do not distinguish placed blocks" in QUARRY_TYPE_POLICY_NOTICE


def test_old_job_discriminator_migrates_as_mine_without_rewriting_actions():
    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE minejob (id INT PRIMARY KEY, plan_json TEXT)"
        )
        connection.exec_driver_sql("CREATE TABLE mineaction (job_id INT, sequence INT)")
        connection.exec_driver_sql("INSERT INTO minejob VALUES (7, 'prior-plan')")
        connection.exec_driver_sql("INSERT INTO mineaction VALUES (7, 12)")
    for _ in range(2):
        migrate_mine_job_kind(engine)
        migrate_mine_job_access(engine)
        migrate_mine_protocol_identity(engine)
    with engine.connect() as connection:
        assert connection.exec_driver_sql(
            "SELECT id, kind, plan_json, access_json FROM minejob"
        ).one() == (7, "mine", "prior-plan", None)
        assert (
            len(
                connection.exec_driver_sql(
                    "SELECT protocol_id FROM minejob"
                ).scalar_one()
            )
            == 32
        )
        assert connection.exec_driver_sql("SELECT * FROM mineaction").one() == (
            7,
            12,
            True,
        )
    engine.dispose()


def test_quarry_survey_window_keeps_its_return_route():
    home, current = (0, 63, 0), (15, 63, 0)
    known = {key((x, 63, 0)): "minecraft:air" for x in range(16)}
    # The trail is the oldest context and is still needed after trimming.
    known.update(
        {key((x, 63, 5)): "minecraft:stone" for x in range(QUARRY_SURVEY_CELLS)}
    )
    assert trim_quarry_survey(known, current, home, set())
    assert len(known) == QUARRY_SURVEY_CELLS // 2
    assert routes(current, known, set())[home][0] == 15
