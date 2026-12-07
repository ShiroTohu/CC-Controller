import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.schemas.mining import MinePlan
from app.schemas.mining_prospecting import CreateProspecting
from app.services.mine_planner import key, routes
from app.services.mining_prospecting import (
    choose_prospecting_step,
    matches_prospecting_target,
    prospecting_plan,
)

HOME = (0, 63, 0)
ORE = "minecraft:diamond_ore"
STONE = "minecraft:stone"


def request(**extra):
    return CreateProspecting(
        computer_id=1,
        expected_home=dict(zip(("x", "y", "z"), HOME)),
        **({"y": 63, "radius": 1, "ore_types": [ORE]} | extra),
    )


def choose(plan, seen, *, current=HOME, occupied=None, resolved=None, fuel=100):
    occupied = occupied or set()
    return choose_prospecting_step(
        plan,
        current,
        seen,
        occupied,
        resolved or set(),
        routes(current, seen, occupied),
        routes(HOME, seen, occupied),
        fuel,
    )


def test_policy_is_exact_y_and_survives_saved_mine_plan():
    plan = prospecting_plan(request())
    assert len(plan.target_cells) == 9
    assert plan.selection.include_unmapped
    assert not plan.admitted and not plan.selection.painted
    assert MinePlan.model_validate_json(plan.model_dump_json()) == plan
    for name in (STONE, ORE):
        assert matches_prospecting_target(plan, (1, 63, 0), name, set(), set())
        assert not matches_prospecting_target(plan, (1, 62, 0), name, set(), set())
        assert not matches_prospecting_target(plan, (2, 63, 0), name, set(), set())
        assert not matches_prospecting_target(
            plan, (1, 63, 0), name, {(1, 63, 0)}, set()
        )
        assert not matches_prospecting_target(
            plan, (1, 63, 0), name, set(), {(1, 63, 0)}
        )
    for name in (
        "minecraft:iron_ore",
        "minecraft:chest",
        "minecraft:sand",
        "minecraft:water",
        "minecraft:lava",
        "minecraft:bedrock",
        "computercraft:turtle_normal",
        "hazard",
    ):
        assert not matches_prospecting_target(plan, (1, 63, 0), name, set(), set())


@pytest.mark.parametrize(
    "extra",
    [
        {"radius": 0},
        {"radius": 17},
        {"radius": True},
        {"radius": 1.5},
        {"y": -65},
        {"y": 320},
        {"ore_types": []},
        {"ore_types": ["x" * 101]},
        {"expected_home": {"x": 30_000_000, "y": 63, "z": 0}},
    ],
)
def test_request_bounds(extra):
    payload = request().model_dump() | extra
    with pytest.raises(ValidationError):
        CreateProspecting.model_validate(payload)


def test_filter_must_be_supported_ores_not_arbitrary_dig_permission():
    for ore in ("minecraft:stone", "minecraft:bedrock", "mod:unreviewed_ore"):
        with pytest.raises(HTTPException) as error:
            prospecting_plan(request(ore_types=[ore]))
        assert error.value.status_code == 422
    assert request().radius == 1
    assert (
        CreateProspecting(
            computer_id=1,
            expected_home={"x": 0, "y": 63, "z": 0},
            y=63,
            ore_types=[ORE],
        ).radius
        == 8
    )


def test_fresh_ore_is_preferred_over_unknown_and_host_rock():
    plan = prospecting_plan(request())
    seen = {key(HOME): "minecraft:air", key((-1, 63, 0)): STONE, key((1, 63, 0)): ORE}
    step = choose(plan, seen)
    assert (step.kind, step.target, step.block_type) == ("dig", (1, 63, 0), ORE)
    # An abandoned or already mined cell never grants another native dig.
    step = choose(plan, seen, resolved={(1, 63, 0)})
    assert step.kind == "inspect"


def test_host_rock_is_opened_only_after_fresh_inspections():
    plan = prospecting_plan(request())
    seen = {
        key(HOME): "minecraft:air",
        key((-1, 63, 0)): STONE,
        key((1, 63, 0)): "minecraft:chest",
        key((0, 63, -1)): "minecraft:iron_ore",
        key((0, 63, 1)): "hazard",
    }
    step = choose(plan, seen)
    assert (step.kind, step.target, step.block_type) == ("dig", (-1, 63, 0), STONE)
    # Fuel and occupancy never get bypassed for a search dig.
    assert choose(plan, seen, fuel=3) is None
    assert choose(plan, seen, occupied={(-1, 63, 0)}) is None


def test_air_only_approach_to_y_and_no_off_level_host_dig():
    plan = prospecting_plan(request(y=61))
    step = choose(plan, {key(HOME): "minecraft:air"})
    assert (step.kind, step.target) == ("inspect", (0, 62, 0))
    seen = {key(HOME): "minecraft:air", key((0, 62, 0)): "minecraft:air"}
    step = choose(plan, seen)
    assert (step.kind, step.target) == ("move", (0, 62, 0))
    seen[key((0, 61, 0))] = STONE
    step = choose(plan, seen, current=(0, 62, 0))
    assert (step.kind, step.target) == ("dig", (0, 61, 0))
    # A fully obstructed off-level shaft cannot turn into an implicit tunnel.
    blocked = {
        key(HOME): "minecraft:air",
        **{
            key(cell): STONE
            for cell in (
                (-1, 63, 0),
                (1, 63, 0),
                (0, 63, -1),
                (0, 63, 1),
                (0, 62, 0),
            )
        },
    }
    assert choose(plan, blocked) is None
