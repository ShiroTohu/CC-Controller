from concurrent.futures import ThreadPoolExecutor

import pytest

from app.core.rate_limits import rate_limits
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.mining import MineAction, MineActionStatus, MineJob
from app.services.mine_planner import HEADINGS, neighbors
from app.services.mine_runtime import MineRuntime
from tests.api.test_mining import (
    JOBS,
    SCOPE,
    mine_post,
    raw_tick,
    receipt,
    register,
    result,
    tick,
)
from tests.api.test_mining import configured as configured
from tests.auth_helpers import device_connect

pytestmark = pytest.mark.usefixtures("configured")
PREVIEW = "/api/v1/mining/access-preview"
QUARRY = "/api/v1/mining/quarry/jobs"
HOME = {"x": -2, "y": 63, "z": 0}
POSE = HOME | {"direction": "east"}
HOST = (-1, 63, 0)
REMOTE = (0, 63, 0)
NEAR = (-2, 63, 1)
STONE, ORE, AIR = "minecraft:stone", "minecraft:iron_ore", "minecraft:air"


@pytest.fixture(autouse=True)
def simulated_turtle_frames(monkeypatch):
    consume = rate_limits.consume

    def skip_frame_pacing(bucket, *args, **kwargs):
        if not bucket[0].startswith(("device-frames", "telemetry")):
            consume(bucket, *args, **kwargs)

    monkeypatch.setattr(rate_limits, "consume", skip_frame_pacing)


def point(cell):
    return dict(zip(("x", "y", "z"), cell))


def coordinates(cell):
    return cell["x"], cell["y"], cell["z"]


def terrain(session, rows):
    observations = [
        Block(**point(cell), name=name, org_id=1, owner_id=1, world_id=1)
        for cell, name in rows.items()
    ]
    session.add_all(observations)
    session.commit()
    return observations


def draft(*cells):
    return {
        "computer_id": 77,
        "expected_home": HOME,
        "selection": {"painted": [point(cell) | {"block_type": ORE} for cell in cells]},
    }


def proposal(client, executor, socket, plan, **live):
    reply = mine_post(client, executor, socket, PREVIEW, plan, pose=POSE, **live)
    assert reply.status_code == 200, reply.text
    return reply.json()


def start(client, executor, socket, plan, corridor=None):
    if corridor is not None:
        plan = plan | {"confirmed_access": corridor}
    reply = mine_post(client, executor, socket, JOBS, plan, pose=POSE)
    assert reply.status_code == 200, reply.text
    job = reply.json()
    assert job["status"] == "paused"
    assert tick(socket, pose=POSE, bound_job=job["id"])["action"] is None
    control = f"{JOBS}/{job['id']}/control"
    reply = mine_post(
        client,
        executor,
        socket,
        control,
        {"action": "resume"},
        pose=POSE,
        bound_job=job["id"],
    )
    assert reply.status_code == 200
    return job["id"], control


def instruction_result(instruction, pose, world):
    assert instruction["expected"] == pose
    kind, observed = instruction["kind"], None
    if kind.startswith("turn_"):
        turn = 1 if kind == "turn_right" else -1
        pose = pose | {
            "direction": HEADINGS[(HEADINGS.index(pose["direction"]) + turn) % 4]
        }
    else:
        cell = coordinates(instruction["target"])
        assert cell in neighbors(coordinates(pose))
        observed = world.get(cell, "minecraft:bedrock")
        if kind == "move":
            assert observed == AIR
            pose = pose | instruction["target"]
        if kind == "dig":
            assert instruction["block_type"] == observed
            world[cell] = observed = AIR
    return result(instruction, observed) | {"pose": pose}


def dig_access(client, executor, socket, plan):
    corridor = proposal(client, executor, socket, plan)["corridor"]
    assert corridor == {"cells": [point(HOST) | {"block_type": STONE}], "dig_budget": 1}
    job, control = start(client, executor, socket, plan, corridor)
    check = tick(socket, pose=POSE, bound_job=job)["action"]
    assert check["kind"] == "inspect" and check["target"] == point(HOST)
    return job, control, finish_access_survey(socket, job, check)


def finish_access_survey(socket, job, check):
    state = tick(
        socket, pose=POSE, bound_job=job, result=result(check, STONE) | {"pose": POSE}
    )
    pose, world = POSE, {HOST: STONE, REMOTE: ORE}
    for _ in range(30):
        dig = state["action"]
        assert dig is not None
        if dig["kind"] == "dig":
            break
        settled = instruction_result(dig, pose, world)
        pose = settled["pose"]
        state = tick(socket, pose=pose, bound_job=job, result=settled)
    else:
        pytest.fail("Bounded air survey did not reach the approved host")
    assert dig["kind"] == "dig" and dig["access"] and dig["block_type"] == STONE
    return dig


def test_armed_access_abort_refunds_only_with_exact_unexecuted_receipt(client, session):
    terrain(session, {HOST: STONE, REMOTE: ORE})
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, **POSE)
        job, control, dig = dig_access(client, executor, socket, draft(REMOTE))
        assert (
            client.post(control + SCOPE, json={"action": "pause"}).json()["status"]
            == "paused"
        )
        recovery = raw_tick(socket, pose=POSE, bound_job=job)
        assert (
            recovery["reconcile"]["armed"]
            and recovery["reconcile"]["action_token"] == dig["action_token"]
        )
        evidence = result(dig, None, "stopped") | {
            "pose": POSE,
            "unexecuted": "fenced_before_start",
        }
        fence = f"{dig['job_token']}:{dig['sequence']}"
        for proof in (None, receipt(dig) | {"action_token": "f" * 32}):
            waiting = raw_tick(
                socket,
                pose=POSE,
                bound_job=job,
                receipt=proof,
                quiescent_for=fence,
                result=evidence,
            )
            assert (
                waiting["active"] and waiting["action"] is None and "ack" not in waiting
            )
            assert "access 1/1" in client.get(JOBS + SCOPE).json()[0]["reason"]
        unfenced = raw_tick(
            socket, pose=POSE, bound_job=job, receipt=receipt(dig), result=evidence
        )
        assert unfenced["active"] and "ack" not in unfenced
        settled = raw_tick(
            socket,
            pose=POSE,
            bound_job=job,
            receipt=receipt(dig),
            quiescent_for=fence,
            result=evidence,
        )
        assert settled["ack"]["sequence"] == dig["sequence"] and not settled["active"]
        assert "access 0/1" in client.get(JOBS + SCOPE).json()[0]["reason"]
        assert (
            mine_post(
                client, executor, socket, control, {"action": "resume"}, pose=POSE
            ).status_code
            == 200
        )
        check = tick(socket, pose=POSE, bound_job=job)["action"]
        assert check["kind"] == "inspect" and check["target"] == point(HOST)
        retry = finish_access_survey(socket, job, check)
        assert retry["action_token"] != dig["action_token"]
        blocked = result(retry, AIR, "blocked") | {"pose": POSE}
        assert not tick(socket, pose=POSE, bound_job=job, result=blocked)["active"]
        assert "access 1/1" in client.get(JOBS + SCOPE).json()[0]["reason"]


def run_no_dig_survey(socket, identifier, state, world, *, fuel=100):
    pose = POSE
    for _ in range(35):
        if not state["active"]:
            return state
        action = state["action"]
        assert action and action["kind"] != "dig"
        observed = instruction_result(action, pose, world)
        pose = observed["pose"]
        state = tick(
            socket, pose=pose, bound_job=identifier, fuel=fuel, result=observed
        )
    pytest.fail("Bounded live air survey did not pause")


@pytest.mark.parametrize("exact", [False, True])
def test_approved_corridor_prefers_air_then_digs_one_host_and_target(
    client, session, exact
):
    world = {coordinates(HOME): AIR, HOST: STONE, REMOTE: ORE, NEAR: ORE}
    terrain(session, world)
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, **POSE)
        plan = draft(REMOTE, NEAR)
        if exact:
            plan["selection"] = {
                "run_shapes": [
                    {
                        "runs": [
                            {"y": y, "z": z, "min_x": x, "max_x": x}
                            for x, y, z in (REMOTE, NEAR)
                        ],
                        "block_types": [ORE],
                    }
                ],
                "include_unmapped": False,
            }
        estimates = proposal(client, executor, socket, plan)
        assert estimates["air_only"] == {
            "ore_targets": 1,
            "moves": 0,
            "host_rock_digs": 0,
        }
        assert estimates["with_corridor"] == {
            "ore_targets": 2,
            "moves": 2,
            "host_rock_digs": 1,
        }
        identifier, _ = start(client, executor, socket, plan, estimates["corridor"])
        pose, acknowledgement, digs = POSE, None, []
        for _ in range(45):
            state = tick(
                socket, pose=pose, bound_job=identifier, result=acknowledgement
            )
            if not state["active"]:
                break
            instruction = state["action"]
            assert instruction is not None
            if instruction["kind"] == "dig":
                digs.append((coordinates(instruction["target"]), instruction["access"]))
            acknowledgement = instruction_result(instruction, pose, world)
            pose = acknowledgement["pose"]
        else:
            pytest.fail("Mine did not complete the short corridor")
        assert digs == [(NEAR, False), (HOST, True), (REMOTE, False)]
        assert coordinates(pose) == coordinates(HOME)
        (summary,) = client.get(JOBS + SCOPE).json()
        assert summary["status"] == "completed" and summary["mined"] == 2
        assert "access 1/1 digs charged" in summary["reason"]
        row = session.get(MineJob, identifier)
        assert MineRuntime.model_validate_json(row.runtime_json).charged_access == [
            HOST
        ]


def test_no_approval_never_authorizes_off_scope_dig(client, session):
    world = {coordinates(HOME): AIR, HOST: STONE, REMOTE: ORE}
    terrain(session, world)
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, **POSE)
        plan = draft(REMOTE)
        assert proposal(client, executor, socket, plan)["corridor"]
        identifier, _ = start(client, executor, socket, plan)
        pose, acknowledgement = POSE, None
        for _ in range(20):
            state = tick(
                socket, pose=pose, bound_job=identifier, result=acknowledgement
            )
            if not state["active"]:
                break
            action = state["action"]
            assert action["kind"] != "dig"
            acknowledgement = instruction_result(action, pose, world)
            pose = acknowledgement["pose"]
        else:
            pytest.fail("Mine did not pause at inaccessible ore")
        assert (
            world[HOST] == STONE
            and session.get(MineJob, identifier).access_json is None
        )
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "paused"


def test_preview_rejects_low_fuel_unknown_occupied_keep_and_stale_host(client, session):
    host, _ = terrain(session, {HOST: STONE, REMOTE: ORE})
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, **POSE)
        plan = draft(REMOTE)
        corridor = proposal(client, executor, socket, plan)["corridor"]
        assert corridor
        assert proposal(client, executor, socket, plan, fuel=3)["corridor"] is None
        kept = plan | {"selection": plan["selection"] | {"keep": [point(HOST)]}}
        assert proposal(client, executor, socket, kept)["corridor"] is None
        rejected = mine_post(
            client,
            executor,
            socket,
            JOBS,
            kept | {"confirmed_access": corridor},
            pose=POSE,
        )
        assert rejected.status_code == 409
        occupant = Computer(org_id=1, owner_id=1, world_id=1, **point(HOST))
        session.add(occupant)
        session.commit()
        assert proposal(client, executor, socket, plan)["corridor"] is None
        session.delete(occupant)
        host.name = "minecraft:deepslate"
        session.commit()
        rejected = mine_post(
            client,
            executor,
            socket,
            JOBS,
            plan | {"confirmed_access": corridor},
            pose=POSE,
        )
        assert rejected.status_code == 409 and "proposal changed" in rejected.text
        session.delete(host)
        session.commit()
        assert proposal(client, executor, socket, plan)["corridor"] is None


def test_refilled_access_host_is_not_dug_again_after_resume(client, session):
    terrain(session, {HOST: STONE, REMOTE: ORE})
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, **POSE)
        identifier, control, dig = dig_access(client, executor, socket, draft(REMOTE))
        move = tick(
            socket,
            pose=POSE,
            bound_job=identifier,
            result=result(dig, AIR) | {"pose": POSE},
        )["action"]
        assert move["kind"] == "move"
        blocked = tick(
            socket,
            pose=POSE,
            bound_job=identifier,
            result=result(move, STONE, "blocked") | {"pose": POSE},
        )
        assert not blocked["active"]
        reply = mine_post(
            client,
            executor,
            socket,
            control,
            {"action": "resume"},
            pose=POSE,
            bound_job=identifier,
        )
        assert reply.status_code == 200
        recheck = tick(socket, pose=POSE, bound_job=identifier)["action"]
        assert recheck["kind"] == "inspect"
        state = tick(
            socket,
            pose=POSE,
            bound_job=identifier,
            result=result(recheck, STONE) | {"pose": POSE},
        )
        state = run_no_dig_survey(socket, identifier, state, {HOST: STONE})
        assert not state["active"] and not state["action"]
        assert client.get(JOBS + SCOPE).json()[0]["mined"] == 0


def test_new_observed_air_route_supersedes_the_old_corridor(client, session):
    terrain(session, {HOST: STONE, REMOTE: ORE})
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, **POSE)
        plan = draft(REMOTE)
        corridor = proposal(client, executor, socket, plan)["corridor"]
        assert corridor
        terrain(session, {(-2, 63, -1): AIR, (-1, 63, -1): AIR, (0, 63, -1): AIR})
        estimates = proposal(client, executor, socket, plan)
        assert estimates["air_only"] == {
            "ore_targets": 1,
            "moves": 6,
            "host_rock_digs": 0,
        }
        assert estimates["corridor"] is None
        rejected = mine_post(
            client,
            executor,
            socket,
            JOBS,
            plan | {"confirmed_access": corridor},
            pose=POSE,
        )
        assert rejected.status_code == 409


@pytest.mark.parametrize(
    "live_fuel, live_host", [(3, STONE), (100, "minecraft:granite")]
)
def test_access_dispatch_requires_live_fuel_and_exact_host(
    client, session, live_fuel, live_host
):
    terrain(session, {HOST: STONE, REMOTE: ORE})
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, **POSE)
        plan = draft(REMOTE)
        identifier, _ = start(
            client,
            executor,
            socket,
            plan,
            proposal(client, executor, socket, plan)["corridor"],
        )
        state = tick(socket, pose=POSE, bound_job=identifier, fuel=live_fuel)
        state = run_no_dig_survey(
            socket, identifier, state, {HOST: live_host}, fuel=live_fuel
        )
        assert not state["active"] and not state["action"]
        row = session.get(MineJob, identifier)
        assert MineRuntime.model_validate_json(row.runtime_json).charged_access == []


def test_live_air_detour_supersedes_approved_access_without_digging_kept_cells(
    client, session
):
    kept = (-2, 62, 0)
    terrain(session, {HOST: STONE, REMOTE: ORE, kept: STONE})
    world = {
        coordinates(HOME): AIR,
        HOST: STONE,
        REMOTE: ORE,
        kept: STONE,
        (-2, 63, -1): AIR,
        (-1, 63, -1): AIR,
        (0, 63, -1): AIR,
    }
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, **POSE)
        plan = draft(REMOTE)
        plan["selection"]["keep"] = [point(kept)]
        approved = proposal(client, executor, socket, plan)["corridor"]
        assert approved and approved["dig_budget"] == 1
        identifier, _ = start(client, executor, socket, plan, approved)
        pose, acknowledged = POSE, None
        digs = []
        for _ in range(65):
            state = tick(socket, pose=pose, bound_job=identifier, result=acknowledged)
            if not state["active"]:
                break
            action = state["action"]
            assert action
            if action["kind"] == "dig":
                digs.append(coordinates(action["target"]))
                assert not action["access"]
            acknowledged = instruction_result(action, pose, world)
            pose = acknowledged["pose"]
        else:
            pytest.fail("Mine did not finish through the newly discovered air")
        (summary,) = client.get(JOBS + SCOPE).json()
        assert summary["status"] == "completed"
        assert digs == [REMOTE] and world[HOST] == world[kept] == STONE


def test_uncertain_access_charge_retains_quarry_scope_until_cancellation_settles(
    client, session
):
    terrain(session, {HOST: STONE, REMOTE: ORE})
    second_pose = {"x": -3, "y": 64, "z": 1, "direction": "north"}
    with (
        device_connect(client, 77) as socket,
        device_connect(client, 78) as other,
        ThreadPoolExecutor() as executor,
    ):
        register(socket, **POSE)
        register(other, **second_pose)
        identifier, control, dig = dig_access(client, executor, socket, draft(REMOTE))
        assert (
            client.post(control + SCOPE, json={"action": "cancel"}).json()["status"]
            == "cancelling"
        )
        unknown = result(dig, AIR, "uncertain") | {"pose": POSE}
        waiting = tick(socket, pose=POSE, bound_job=identifier, result=unknown)
        assert waiting["active"] and waiting["action"] is None
        row = session.get(MineJob, identifier)
        assert MineRuntime.model_validate_json(row.runtime_json).charged_access == [
            HOST
        ]
        assert (
            session.get(MineAction, (identifier, dig["sequence"])).status
            == MineActionStatus.UNCERTAIN
        )
        quarry = {
            "computer_id": 78,
            "expected_home": point(coordinates(second_pose)),
            "plan": {"chunks": [{"x": -1, "z": 0}], "min_y": 63, "max_y": 63},
        }
        denied = mine_post(client, executor, other, QUARRY, quarry, pose=second_pose)
        assert denied.status_code == 409 and "overlaps" in denied.text
        settled = tick(
            socket,
            pose=POSE,
            bound_job=identifier,
            result=result(dig, AIR) | {"pose": POSE},
        )
        assert not settled["active"] and settled["action"] is None
        assert settled["ack"]["sequence"] == dig["sequence"]
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "cancelled"
        allowed = mine_post(client, executor, other, QUARRY, quarry, pose=second_pose)
        assert allowed.status_code == 200
