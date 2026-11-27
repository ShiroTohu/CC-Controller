from types import SimpleNamespace
import pytest
from fastapi import HTTPException
from app.core.rate_limits import RateLimits
from app.models.auth import Organisation, User
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.exploration import ExplorationVisit
from app.services.access import get_scope
from app.services.exploration_planner import (
    PlanningLimit,
    WorldMap,
    adjacent,
    edge_key,
    search,
)


class Voxels:
    settings = SimpleNamespace(exploration_search_nodes=1000)

    def __init__(self, cells, scanned=None):
        self.cells, self.surveyed = cells, set(cells) if scanned is None else scanned

    def get(self, value):
        return self.cells.get(value)

    def scanned(self, value):
        return value in self.surveyed

    def budget(self):
        pass


def test_astar_avoids_trees_and_unknown_cells_and_supports_caves():
    cells = {(x, 63, z): "air" for x in range(5) for z in range(3)}
    cells[(2, 63, 0)], cells[(2, 63, 1)] = "minecraft:oak_log", "minecraft:oak_leaves"
    world = Voxels(cells)
    route = search(world, (0, 63, 0), (4, 63, 0))
    assert len(route) == 8 and all(cells[cell] == "air" for cell in route)
    assert search(world, (0, 63, 0), (100, 63, 0)) is None
    cells[(0, 62, 0)], cells[(0, 61, 0)] = "air", "air"
    assert len(search(world, (0, 63, 0), (0, 61, 0))) == 2
    route = search(
        world, (0, 63, 0), (4, 63, 0), avoided={edge_key((0, 63, 0), (1, 63, 0)): 1}
    )
    assert route[0] != (1, 63, 0)


def test_frontiers_prefer_surface_over_open_sky_and_search_is_bounded():
    cells = {
        (0, 63, 0): "air",
        (1, 63, 0): "air",
        (2, 63, 0): "air",
        (0, 64, 0): "air",
        (2, 62, 0): "stone",
    }
    for cell in ((0, 63, 0), (1, 63, 0)):
        for neighbor in adjacent(cell):
            cells.setdefault(neighbor, "stone")
    world = Voxels(cells, {(0, 63, 0), (1, 63, 0)})
    assert search(world, (0, 63, 0), home=(0, 63, 0))[-1] == (2, 63, 0)
    long = Voxels({(x, 63, 0): "air" for x in range(200)})
    long.settings = SimpleNamespace(exploration_search_nodes=100)
    with pytest.raises(PlanningLimit):
        search(long, (0, 63, 0), (199, 63, 0))


def test_legacy_survey_flags_do_not_hide_missing_boundary_observations():
    world = Voxels({(0, 63, 0): "air"}, {(0, 63, 0)})
    assert search(world, (0, 63, 0), home=(0, 63, 0)) == [], (
        "resurvey missing neighbors instead of falsely declaring completion"
    )


def test_shared_world_lookup_obeys_map_permissions_and_cache_limit(client, session):
    owner = session.get(User, 1)
    owner.role = "member"
    other = User(
        id=2,
        org_id=1,
        username="other",
        password_hash=owner.password_hash,
        role="member",
    )
    session.add(owner)
    session.add(other)
    session.add(
        Computer(
            id=82, org_id=1, owner_id=2, world_id=1, x=50, y=63, z=0, type="turtle"
        )
    )
    session.add(
        Block(org_id=1, owner_id=2, world_id=1, x=10, y=63, z=0, name="minecraft:air")
    )
    session.add(
        ExplorationVisit(
            computer_id=82,
            org_id=1,
            owner_id=2,
            world_id=1,
            dimension="minecraft:overworld",
            x=10,
            y=63,
            z=0,
            scanned=True,
        )
    )
    session.add(
        Block(
            org_id=1,
            owner_id=1,
            world_id=1,
            dimension="minecraft:the_nether",
            x=11,
            y=63,
            z=0,
            name="minecraft:stone",
        )
    )
    session.commit()
    settings = SimpleNamespace(
        exploration_search_seconds=10, exploration_cache_chunks=1
    )

    def lookup():
        return WorldMap(session, get_scope(session, owner, 1), 81, (0, 63, 0), settings)

    private = lookup()
    assert private.get((10, 63, 0)) is None and not private.scanned((10, 63, 0))
    org = session.get(Organisation, 1)
    org.share_map = True
    session.add(org)
    session.commit()
    shared = lookup()
    assert shared.get((10, 63, 0)) == "air" and shared.scanned((10, 63, 0))
    assert shared.get((11, 63, 0)) is None, "dimension boundary still applies"
    shared.get((16, 63, 0))
    shared.get((32, 63, 0))
    assert len(shared.chunks) == 1, "map growth must not grow the per-request cache"


def test_batch_rate_reservation_does_not_starve_a_six_cell_report(monkeypatch):
    clock = [0.0]
    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: clock[0])
    limits = RateLimits()
    limits.consume(("sample", 1), 1, burst=10, amount=6)
    with pytest.raises(HTTPException):
        limits.consume(("sample", 1), 1, burst=10, amount=6)
    assert limits.buckets[("sample", 1)].tokens == 4
    clock[0] = 120
    limits.consume(("sample", 1), 1, burst=10, amount=6)
    assert limits.buckets[("sample", 1)].tokens == 0
