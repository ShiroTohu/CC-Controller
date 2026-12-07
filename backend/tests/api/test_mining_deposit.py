from concurrent.futures import ThreadPoolExecutor
from json import loads, dumps

import pytest

from app.models.mining import MineJob
from app.services.mine_planner import HEADINGS
from tests.api.test_mining import (
    HOME, JOBS, POSE, SCOPE, TARGET, draft, mine_post, register, result, tick,
)
from tests.api.test_mining import configured as configured
from tests.auth_helpers import device_connect

pytestmark = pytest.mark.usefixtures("configured")
DEPOSIT = HOME | {"y": HOME["y"] + 1}
AIR, STONE = "minecraft:air", "minecraft:stone"


def create(client, executor, socket, *, deposit=DEPOSIT, target=TARGET):
    data = draft(target=target) | {"deposit_point": deposit}
    saved = mine_post(client, executor, socket, JOBS, data, deposit_protocol=1)
    assert saved.status_code == 200, saved.text
    job = saved.json()["id"]
    resumed = mine_post(
        client, executor, socket, f"{JOBS}/{job}/control", {"action": "resume"},
        deposit_protocol=1,
    )
    assert resumed.status_code == 200, resumed.text
    return job


def drive(client, socket, job, world, *, backpressure=False, blocked=False, deposit=DEPOSIT):
    world.setdefault(tuple(HOME.values()), AIR)
    pose, receipt, slots = POSE.copy(), None, 4
    actions, unloads = [], 0
    pressured = False
    for _ in range(150):
        response = tick(
            socket, bound_job=job, pose=pose, result=receipt,
            deposit_protocol=1, free_slots=slots,
        )
        action = response.get("action")
        if not action:
            summary = client.get(JOBS + SCOPE).json()[0]
            if summary["status"] != "running":
                return summary, actions
            receipt = None
            continue
        kind = action["kind"]
        actions.append(kind)
        target = action.get("target")
        observed = None
        if kind.startswith("turn"):
            offset = -1 if kind == "turn_left" else 1
            pose = pose | {"direction": HEADINGS[(HEADINGS.index(pose["direction"]) + offset) % 4]}
        elif kind == "move":
            assert world.get(tuple(target.values()), STONE) == AIR
            pose = pose | target
            observed = AIR
            if backpressure and not pressured:
                slots, pressured = 1, True
        elif kind == "inspect":
            observed = world.get(tuple(target.values()), STONE)
        elif kind == "dig":
            cell = tuple(target.values())
            assert world.get(cell, STONE) == STONE
            world[cell] = AIR
            observed = AIR
        elif kind == "unload":
            unloads += 1
            assert target == deposit
            observed = "minecraft:chest"
            slots = 4
        else:
            raise AssertionError(kind)
        receipt = result(action, observed) | {"pose": pose}
        if kind == "unload":
            receipt |= {
                "deposit_done": unloads % 2 == 0,
                "status": "blocked" if blocked else "ok",
                "reason": "Deposit container full or refused mined resources" if blocked else None,
            }
    raise AssertionError("Deposit workflow did not terminate")


def test_completion_unloads_before_finishing_and_refreshes_pending_region(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job = create(client, executor, socket)
        summary, actions = drive(client, socket, job, {})
        assert summary["status"] == "completed"
        assert actions.count("dig") == 1 and actions.count("unload") == 2
        assert client.get(f"{JOBS}/{job}/region" + SCOPE).json() == {"runs": []}


def test_inventory_pressure_unloads_and_resumes_before_final_deposit(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job = create(client, executor, socket, target=TARGET | {"z": -2})
        world = {tuple(TARGET.values()): AIR}
        summary, actions = drive(client, socket, job, world, backpressure=True)
        assert summary["status"] == "completed"
        assert actions.count("unload") == 4
        assert actions.index("unload") < actions.index("dig")


def test_full_container_pauses_without_completing_or_digging_container(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job = create(client, executor, socket)
        summary, actions = drive(client, socket, job, {}, blocked=True)
        assert summary["status"] == "paused"
        assert "full" in summary["reason"] and actions.count("unload") == 1
        assert summary["mined"] == 1


def test_unmapped_distant_container_uses_inspected_air_and_returns_home(client):
    deposit = HOME | {"x": HOME["x"] + 2}
    approach = HOME | {"x": HOME["x"] + 1}
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job = create(client, executor, socket, deposit=deposit)
        summary, actions = drive(
            client, socket, job, {tuple(approach.values()): AIR}, deposit=deposit,
        )
        assert summary["status"] == "completed"
        assert actions.count("move") == 2 and actions.count("dig") == 1


def test_inaccessible_container_pauses_without_incidental_digs(client):
    deposit = HOME | {"x": HOME["x"] + 5}
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job = create(client, executor, socket, deposit=deposit)
        summary, actions = drive(client, socket, job, {}, deposit=deposit)
        assert summary["status"] == "paused" and "inaccessible" in summary["reason"]
        assert actions.count("dig") == 1 and "unload" not in actions


def test_deposit_requires_updated_controller_and_rejects_second_same_turtle_job(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        rejected = mine_post(client, executor, socket, JOBS, draft() | {"deposit_point": DEPOSIT})
        assert rejected.status_code == 409 and "deposits" in rejected.text
        created = mine_post(client, executor, socket, JOBS, draft())
        assert created.status_code == 200
        rejected = mine_post(client, executor, socket, JOBS, draft(), available=False)
        assert rejected.status_code == 409 and "unfinished Mine" in rejected.text
        assert len(client.get(JOBS + SCOPE).json()) == 1


def test_persisted_old_job_without_deposit_fields_keeps_manual_service_behavior(client, session):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        saved = mine_post(client, executor, socket, JOBS, draft())
        job = session.get(MineJob, saved.json()["id"])
        state = loads(job.runtime_json)
        state.pop("deposit_point")
        state.pop("deposit_done")
        job.runtime_json = dumps(state)
        session.commit()
        resumed = mine_post(client, executor, socket, f"{JOBS}/{job.id}/control", {"action": "resume"})
        assert resumed.status_code == 200
        response = tick(socket, bound_job=job.id, free_slots=1)
        assert response["action"] is None
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "servicing"


def test_paused_job_can_edit_or_remove_unmapped_deposit_without_reassignment(client, session):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        saved = mine_post(
            client, executor, socket, JOBS, draft() | {"deposit_point": DEPOSIT},
            deposit_protocol=1,
        ).json()
        path = f"{JOBS}/{saved['id']}/deposit"
        new_point = DEPOSIT | {"x": 150}
        updated = mine_post(
            client, executor, socket, path, {"deposit_point": new_point},
            deposit_protocol=1,
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["computer_id"] == 77
        assert updated.json()["deposit_point"] == new_point
        session.expire_all()
        assert loads(session.get(MineJob, saved["id"]).runtime_json)["deposit_point"] == new_point
        rejected = mine_post(
            client, executor, socket, path, {"deposit_point": TARGET}, deposit_protocol=1,
        )
        assert rejected.status_code == 422
        removed = mine_post(
            client, executor, socket, path, {"deposit_point": None}, deposit_protocol=1,
        )
        assert removed.status_code == 200 and removed.json()["deposit_point"] is None


def test_running_or_unsettled_job_deposit_is_not_silently_changed(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job = create(client, executor, socket)
        path = f"{JOBS}/{job}/deposit"
        response = client.post(path + SCOPE, json={"deposit_point": None})
        assert response.status_code == 409 and "Pause" in response.text
        action = tick(socket, bound_job=job, deposit_protocol=1)["action"]
        assert action["kind"] == "inspect"
        client.post(f"{JOBS}/{job}/control" + SCOPE, json={"action": "pause"})
        rejected = mine_post(
            client, executor, socket, path, {"deposit_point": None}, deposit_protocol=1,
        )
        assert rejected.status_code == 409 and "outstanding action" in rejected.text
        assert client.get(JOBS + SCOPE).json()[0]["deposit_point"] == DEPOSIT


def test_missing_deposit_capability_pauses_before_any_new_mining_action(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job = create(client, executor, socket)
        response = tick(socket, bound_job=job)
        assert response["action"] is None
        summary = client.get(JOBS + SCOPE).json()[0]
        assert summary["status"] == "paused" and "controller" in summary["reason"]


def test_cancelled_job_no_longer_marks_its_unmined_block_pending(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job = mine_post(client, executor, socket, JOBS, draft()).json()["id"]
        assert client.get(f"{JOBS}/{job}/region" + SCOPE).json()["runs"]
        cancelled = client.post(f"{JOBS}/{job}/control" + SCOPE, json={"action": "cancel"})
        assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"
        assert client.get(f"{JOBS}/{job}/region" + SCOPE).json() == {"runs": []}
