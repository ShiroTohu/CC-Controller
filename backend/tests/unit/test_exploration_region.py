from fastapi import HTTPException
import pytest
from app.schemas.exploration_region import FillExplorationGap
from app.schemas.mining_region import MiningRunRegion
from app.services.exploration_planner import search
from app.services.exploration_region import fill_gap, scan_targets
from tests.unit.test_exploration_planner import Voxels


def test_known_air_transit_can_leave_mask_but_search_and_scans_do_not_wander():
    cells = {(x, 63, 1): "air" for x in range(4)}
    cells[(0, 63, 0)] = "air"
    cells[(3, 63, 0)] = "air"
    region = MiningRunRegion(runs=[dict(y=63, z=0, min_x=3, max_x=4)])
    world = Voxels(cells)
    route = search(world, (0, 63, 0), home=(0, 63, 0), region=region)
    assert route == [(0, 63, 1), (1, 63, 1), (2, 63, 1), (3, 63, 1), (3, 63, 0)]
    assert scan_targets(world, route[-1], region) == [(4, 63, 0)]
    assert scan_targets(world, (0, 63, 0), region) == []
    # No blind crossing the unknown corridor cell.
    del cells[(1, 63, 1)]
    assert search(world, (0, 63, 0), home=(0, 63, 0), region=region) is None


def test_scoped_search_ignores_unscanned_outside_frontiers_and_holes():
    world = Voxels({(0, 63, 0): "air", (1, 63, 0): "air"}, scanned=set())
    region = MiningRunRegion(runs=[
        dict(y=63, z=0, min_x=1, max_x=1),
        dict(y=63, z=0, min_x=3, max_x=3),
    ])
    assert search(world, (0, 63, 0), home=(0, 63, 0), region=region) is None


def test_fill_traverses_known_air_for_leak_detection_but_never_selects_it():
    data = FillExplorationGap(
        seed=dict(x=0, y=63, z=0), lower=dict(x=-2, y=61, z=-2), upper=dict(x=2, y=65, z=2)
    )
    cells = {(x, y, z): "stone" for x in range(-2, 3) for y in range(61, 66) for z in range(-2, 3)}
    del cells[(0, 63, 0)]
    cells[(1, 63, 0)] = "air"
    selected = fill_gap(Voxels(cells), data)
    assert selected.volume == 1 and selected.contains((0, 63, 0))
    assert not selected.contains((1, 63, 0))
    cells[(2, 63, 0)] = "air"
    with pytest.raises(HTTPException, match="not enclosed"):
        fill_gap(Voxels(cells), data)


def test_layer_fill_selects_a_gap_open_above_but_rejects_a_side_leak():
    data = FillExplorationGap(
        seed=dict(x=0, y=63, z=0),
        lower=dict(x=-2, y=63, z=-2),
        upper=dict(x=2, y=63, z=2),
        layer_only=True,
    )
    adjacent_walls = {(x, 63, z): "stone" for x, z in ((-1, 0), (0, -1), (1, 0), (0, 1))}
    assert fill_gap(Voxels(adjacent_walls), data).volume == 1
    del adjacent_walls[(1, 63, 0)]
    with pytest.raises(HTTPException, match="not enclosed"):
        fill_gap(Voxels(adjacent_walls), data)
