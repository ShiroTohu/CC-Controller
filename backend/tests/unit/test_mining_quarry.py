import pytest
from pydantic import ValidationError

from app.schemas.mining_quarry import MAX_QUARRY_CELLS, MiningChunk, QuarryPlan
from app.services.mining_quarry import QUARRY_TYPE_POLICY_NOTICE, matches_quarry_target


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
