"""In-process API + durable device-protocol simulations; no live backend."""

from concurrent.futures import ThreadPoolExecutor
from itertools import count

import pytest

from sqlmodel import select

from app.models.blocks import Block
from app.models.mining import MineAction, MineActionStatus
from app.core.config import get_settings
from app.services.mine_runtime import recover_mines
from tests.api.test_mining import (
    HOME,
    JOBS,
    POSE,
    SCOPE,
    LOADER,
    mine_post,
    receipt,
    register,
    result,
    tick,
)
from tests.auth_helpers import device_connect

PROSPECTING = "/api/v1/mining/prospecting/jobs"
ORE = "minecraft:diamond_ore"


@pytest.fixture(autouse=True)
def simulated_rate_clock(monkeypatch):
    # Simulate normal elapsed telemetry time without sleeping or changing the
    # production limiter. Durable action expiry still uses the real wall clock.
    clock = count(1_000)
    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: next(clock))
    monkeypatch.setattr(get_settings(), "mining_chunk_loaders", [LOADER])


def draft(y=63, radius=1):
    return {
        "computer_id": 77,
        "expected_home": HOME,
        "y": y,
        "radius": radius,
        "ore_types": [ORE],
    }


def begin(client, executor, socket, **settings):
    created = mine_post(client, executor, socket, PROSPECTING, draft(**settings))
    assert created.status_code == 200, created.text
    job = created.json()
    assert "Prospecting Y" in job["reason"]
    path = f"{JOBS}/{job['id']}/control"
    resumed = mine_post(
        client, executor, socket, path, {"action": "resume"}, bound_job=job["id"]
    )
    assert resumed.status_code == 200, resumed.text
    return job["id"], path


def execute(instruction, pose, terrain, *, dig_y=63):
    target = instruction.get("target")
    observed = None
    kind = instruction["kind"]
    if kind in ("inspect", "dig", "move"):
        cell = tuple(target[axis] for axis in ("x", "y", "z"))
        observed = terrain.get(cell, "minecraft:stone")
    if kind == "dig":
        assert target["y"] == dig_y
        assert instruction["block_type"] == observed
        assert observed in ("minecraft:stone", ORE)
        terrain[cell] = observed = "minecraft:air"
    if kind == "move":
        assert observed == "minecraft:air"
        pose = pose | target
    if kind.startswith("turn_"):
        headings = ["north", "east", "south", "west"]
        pose = pose | {
            "direction": headings[
                (headings.index(pose["direction"]) + (-1 if kind == "turn_left" else 1))
                % 4
            ]
        }
    return pose, {
        **receipt(instruction),
        "status": "ok",
        "pose": pose,
        "observed": observed,
    }


def test_prospects_fresh_unmapped_ore_behind_host_rock_and_returns_home(
    client,
    session,
):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        assert session.exec(select(Block)).all() == []
        job, _ = begin(client, executor, socket)
        ore = (HOME["x"] - 1, 63, HOME["z"] - 1)
        terrain = {tuple(HOME.values()): "minecraft:air", ore: ORE}
        pose, prior = dict(POSE), None
        dug = []
        for _ in range(150):
            response = tick(socket, bound_job=job, pose=pose, result=prior)
            action = response.get("action")
            if action is None:
                summary = client.get(JOBS + SCOPE).json()[0]
                assert summary["status"] == "completed", summary
                break
            if action["kind"] == "dig":
                target = tuple(action["target"][axis] for axis in ("x", "y", "z"))
                assert abs(target[0] - HOME["x"]) <= 1
                assert abs(target[2] - HOME["z"]) <= 1
                assert target not in dug
                dug.append(target)
            pose, prior = execute(action, pose, terrain)
        else:
            raise AssertionError("Prospecting did not finish within its bounded area")
        assert ore in dug and len(dug) == 8
        assert summary["mined"] == 8 and summary["total"] == 9
        assert {axis: pose[axis] for axis in HOME} == HOME
        journals = session.exec(
            select(MineAction).where(MineAction.job_id == job)
        ).all()
        assert all(
            action.armed and action.status == MineActionStatus.SUCCEEDED
            for action in journals
        )
        observed_ore = session.exec(
            select(Block).filter_by(x=ore[0], y=ore[1], z=ore[2])
        ).all()
        assert observed_ore[-1].name == "minecraft:air"


def test_y_travel_is_checked_and_off_level_solid_pauses_not_digs(
    client,
):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job, _ = begin(client, executor, socket, y=61)
        prior, pose = None, dict(POSE)
        for _ in range(30):
            response = tick(socket, bound_job=job, pose=pose, result=prior)
            action = response.get("action")
            if action is None:
                break
            assert action["kind"] != "dig"
            # Block every checked approach: it must not silently tunnel.
            pose, prior = execute(action, pose, {})
        summary = client.get(JOBS + SCOPE).json()[0]
        assert (
            summary["status"] == "paused"
            and "No safe prospecting frontier" in summary["reason"]
        )


def test_same_turtle_concurrency_and_equipment_checks_are_reused(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        refused = mine_post(
            client, executor, socket, PROSPECTING, draft(), right_locked=False
        )
        assert refused.status_code == 409 and "locked chunk loader" in refused.text
        created = mine_post(client, executor, socket, PROSPECTING, draft())
        assert created.status_code == 200
        duplicate = mine_post(client, executor, socket, PROSPECTING, draft())
        assert duplicate.status_code == 409 and "unfinished Mine" in duplicate.text
        invalid = mine_post(
            client,
            executor,
            socket,
            PROSPECTING,
            draft() | {"ore_types": ["minecraft:chest"]},
        )
        assert invalid.status_code == 409  # Existing reservation takes precedence.


def test_stop_and_server_restart_preserve_durable_prospecting_job(client, session):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job, path = begin(client, executor, socket)
        pose, prior = dict(POSE), None
        for _ in range(5):
            inspect = tick(socket, bound_job=job, pose=pose, result=prior)["action"]
            if inspect["kind"] == "inspect":
                break
            pose, prior = execute(inspect, pose, {})
        assert inspect["kind"] == "inspect"
        stopped = tick(
            socket,
            bound_job=job,
            stop_job=job,
            stop_run=inspect["run_id"],
            pose=pose,
            result=result(inspect, "minecraft:stone") | {"pose": pose},
        )
        assert stopped["action"] is None and not stopped["active"]
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "paused"
        resumed = mine_post(
            client,
            executor,
            socket,
            path,
            {"action": "resume"},
            bound_job=job,
            pose=pose,
        )
        assert resumed.status_code == 200
        next_action = tick(socket, bound_job=job, pose=pose)["action"]
        assert (
            next_action["kind"] == "inspect"
        )  # Resume discarded stale solid observations.
        recover_mines(session.get_bind())
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "paused"
        recovery = client.get(f"{JOBS}/{job}/reconcile" + SCOPE)
        assert recovery.status_code == 200
        assert recovery.json()["sequence"] == next_action["sequence"]


def test_prospecting_rejects_unreviewed_ore_permission(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        invalid = mine_post(
            client,
            executor,
            socket,
            PROSPECTING,
            draft() | {"ore_types": ["minecraft:chest"]},
        )
        assert (
            invalid.status_code == 422 and "Unsupported prospecting ore" in invalid.text
        )


def test_descends_checked_air_to_selected_y_and_discovers_new_ore(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job, _ = begin(client, executor, socket, y=61)
        ore = (HOME["x"], 61, HOME["z"])
        terrain = {
            (HOME["x"], 63, HOME["z"]): "minecraft:air",
            (HOME["x"], 62, HOME["z"]): "minecraft:air",
            ore: ORE,
        }
        pose, prior, entered_y = dict(POSE), None, False
        for _ in range(160):
            response = tick(socket, bound_job=job, pose=pose, result=prior)
            action = response.get("action")
            if action is None:
                summary = client.get(JOBS + SCOPE).json()[0]
                assert summary["status"] == "completed", summary
                break
            pose, prior = execute(action, pose, terrain, dig_y=61)
            entered_y |= pose["y"] == 61
        else:
            raise AssertionError("Did not finish the chosen Y")
        assert entered_y and terrain[ore] == "minecraft:air"
        assert {axis: pose[axis] for axis in HOME} == HOME


def test_prospecting_reserves_area_against_other_turtles_and_scope(client):
    with (
        device_connect(client, 77) as socket,
        device_connect(client, 78) as second,
        ThreadPoolExecutor() as executor,
    ):
        register(socket)
        register(second, x=HOME["x"] - 2)
        created = mine_post(client, executor, socket, PROSPECTING, draft())
        assert created.status_code == 200
        second_pose = POSE | {"x": HOME["x"] - 2}
        overlapping = mine_post(
            client,
            executor,
            second,
            PROSPECTING,
            draft()
            | {"computer_id": 78, "expected_home": HOME | {"x": second_pose["x"]}},
            pose=second_pose,
        )
        assert overlapping.status_code == 409 and "overlaps" in overlapping.text
        wrong_dimension = client.post(
            PROSPECTING + SCOPE.replace("overworld", "the_nether"), json=draft()
        )
        assert wrong_dimension.status_code == 404


def test_uncertain_prospecting_dig_is_not_replayed_and_cancel_waits(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job, path = begin(client, executor, socket)
        pose, prior = dict(POSE), None
        for _ in range(40):
            action = tick(socket, bound_job=job, pose=pose, result=prior)["action"]
            if action["kind"] == "dig":
                break
            pose, prior = execute(action, pose, {})
        assert action["kind"] == "dig"
        uncertain = tick(
            socket,
            bound_job=job,
            pose=pose,
            result={
                **receipt(action),
                "status": "uncertain",
                "pose": pose,
                "observed": "minecraft:air",
            },
        )
        assert uncertain["action"] is None and uncertain["quiesce"]
        assert client.get(JOBS + SCOPE).json()[0]["mined"] == 0
        cancelled = client.post(path + SCOPE, json={"action": "cancel"})
        assert cancelled.json()["status"] == "cancelling"
        assert tick(socket, bound_job=job, pose=pose)["action"] is None
        settled = tick(
            socket,
            bound_job=job,
            pose=pose,
            result={
                **receipt(action),
                "status": "ok",
                "pose": pose,
                "observed": "minecraft:air",
            },
        )
        assert not settled["active"] and settled["action"] is None
        summary = client.get(JOBS + SCOPE).json()[0]
        assert summary["status"] == "cancelled" and summary["mined"] == 1


def test_full_inventory_returns_through_air_then_waits_for_service(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job, _ = begin(client, executor, socket)
        terrain = {tuple(HOME.values()): "minecraft:air"}
        pose, prior = dict(POSE), None
        for _ in range(50):
            action = tick(socket, bound_job=job, pose=pose, result=prior)["action"]
            pose, prior = execute(action, pose, terrain)
            if {axis: pose[axis] for axis in HOME} != HOME:
                break
        assert {axis: pose[axis] for axis in HOME} != HOME
        for _ in range(20):
            response = tick(
                socket,
                bound_job=job,
                pose=pose,
                result=prior,
                free_slots=1,
            )
            action = response.get("action")
            if action is None:
                break
            assert action["kind"] not in ("dig", "inspect")
            pose, prior = execute(action, pose, terrain)
        summary = client.get(JOBS + SCOPE).json()[0]
        assert summary["status"] == "servicing"
        assert {axis: pose[axis] for axis in HOME} == HOME
        assert "Unload and refuel" in summary["reason"]
