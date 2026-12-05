import pytest
from pydantic import ValidationError

from app.schemas.mining_region import MAX_MINING_RUNS, MiningRun, MiningRunRegion
from app.schemas.mining_quarry import QuarryPlan
from app.schemas.mining_search import SearchSelection


def run(min_x, max_x, *, y=-64, z=-33):
    return {"y": y, "z": z, "min_x": min_x, "max_x": max_x}


@pytest.mark.parametrize(
    "runs",
    [
        [],
        [run(2, 1)],
        [run(True, 1)],
        [run("0", 1)],
        [run(0, 1, y=-65)],
        [run(0, 1, z=30_000_001)],
        [run(-30_000_001, -30_000_001)],
        [run(0, 1) | {"extra": 1}],
        [run(0, 2), run(1, 3)],
        [run(0, 2), run(3, 4)],
        [run(0, 0), run(0, 0)],
        [run(0, 0, z=1), run(2, 2, z=0)],
        [run(0, 0, y=1), run(2, 2, y=0)],
        [run(-30_000_000, 30_000_000)],
        [run(0, 65_535), run(0, 0, z=0)],
        [run(0, 0)] * (MAX_MINING_RUNS + 1),
    ],
)
def test_rejects_invalid_wire_regions(runs):
    with pytest.raises(ValidationError):
        MiningRunRegion(runs=runs)


def test_inclusive_membership_and_box_clipping_do_not_fill_gaps():
    region = MiningRunRegion(
        runs=[run(-50, -31), run(-29, 150), run(-30, -30, z=-32), run(-30, -30, y=2)]
    )
    assert region.volume == 202
    assert region.contains((-50, -64, -33))
    assert region.contains((150, -64, -33))
    assert not region.contains((-30, -64, -33))
    assert not region.contains((-29, -63, -33))
    assert list(region.clipped_runs((-34, -64, -33), (-27, -63, -32))) == [
        MiningRun(**run(-34, -31)),
        MiningRun(**run(-29, -27)),
        MiningRun(**run(-30, -30, z=-32)),
    ]
    assert not list(region.clipped_runs((-30, -64, -33), (-30, -64, -33)))
    assert region.minimum_radius((-30, -64, -33)) == 1
    assert region.minimum_radius((-30, 2, -33)) == 0


@pytest.mark.parametrize("selection_type", [SearchSelection, QuarryPlan])
def test_rejects_mixed_incomplete_and_empty_variants(selection_type):
    fields = (
        {"ore_types": ["minecraft:iron_ore"]}
        if selection_type is SearchSelection
        else {}
    )
    for invalid in (
        {},
        {"runs": []},
        {"runs": [run(0, 0)], "chunks": []},
        {"runs": [run(0, 0)], "min_y": None},
        {"chunks": [{"x": 0, "z": 0}], "min_y": -1},
        {"chunks": [{"x": 0, "z": 0}], "min_y": -1, "max_y": 0, "runs": None},
    ):
        with pytest.raises(ValidationError):
            selection_type.model_validate(fields | invalid)
    exact = selection_type.model_validate(fields | {"runs": [run(0, 65_535)]})
    assert exact.volume == 65_536
    assert not {"chunks", "min_y", "max_y"} & exact.model_dump().keys()
    legacy = selection_type.model_validate(
        fields | {"chunks": [{"x": 0, "z": 0}], "min_y": -1, "max_y": 0}
    )
    assert "runs" not in legacy.model_dump()
