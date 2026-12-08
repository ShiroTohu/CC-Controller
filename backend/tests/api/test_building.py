"""Exercise browser endpoints and the registered turtle WebSocket, no live services."""
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from sqlmodel import select

from app.models.blocks import Block
from app.models.building import BuildAction, BuildJob
from app.models.exploration import ExplorationJob
from app.services.build_runtime import recover_builds
from tests.api.test_server_exploration import payload as exploration_payload
from tests.auth_helpers import device_connect

POSE = {"x": -7, "y": 63, "z": 0, "direction": "north"}
HOME = {axis: POSE[axis] for axis in ("x", "y", "z")}
TARGET = HOME | {"z": -1}
SCOPE = "?world_id=1&dimension=minecraft:overworld"
JOBS = "/api/v1/building/jobs"


def register(socket, **extra):
    socket.send_json({"message": "register", "data": {
        **POSE, "program_status": "idle", "build_control": 1, **extra,
    }})
    assert socket.receive_json()["message"] == "registered"


def receipt(action):
    return {key: action[key] for key in (
        "job_id", "sequence", "job_token", "action_token", "journal_id")}


def raw_tick(socket, **extra):
    socket.send_json({"message": "build_tick", "data": {
        "pose": POSE, "available": True, "fuel": 100, "free_slots": 15,
        "journal_ok": True, "journal_protocol": 2, "journal_id": "123:456:1",
        "boot_id": "123:456", "build_protocol": 1,
        "inventory": {"1": {"name": "minecraft:stone", "count": 1}},
        "receipt": getattr(socket, "_build_receipt", None), **extra,
    }})
    message = socket.receive_json()
    assert message["message"] == "build_state", message
    return message["data"]


def tick(socket, **extra):
    response = raw_tick(socket, **extra)
    pending = response.get("action")
    if pending and not pending["execute"]:
        socket._build_receipt = receipt(pending)
        armed = raw_tick(socket, **(extra | {
            "result": None, "receipt": socket._build_receipt,
        }))
        assert armed["action"]["execute"] is True, armed
        return armed
    return response


def build_post(client, executor, socket, path, data, **live):
    future = executor.submit(client.post, path + SCOPE, json=data)
    probe = socket.receive_json()
    assert probe["message"] == "build_probe", probe
    raw_tick(socket, probe=probe["data"]["id"], **live)
    return future.result(timeout=5)


def draft(**extra):
    return {"computer_id": 77, "expected_home": HOME, "request_id": uuid4().hex,
            "blocks": [{**TARGET, "block_type": "minecraft:stone"}], **extra}


def outcome(action, observed, status="ok", **extra):
    return {**receipt(action), "status": status, "pose": POSE,
            "observed": observed, **extra}


def begin(client, executor, socket, data=None):
    created = build_post(client, executor, socket, JOBS, data or draft())
    assert created.status_code == 200, created.text
    job = created.json()["id"]
    inspect = tick(socket, bound_job=job)["action"]
    assert inspect["kind"] == "inspect"
    place = tick(socket, bound_job=job,
                 result=outcome(inspect, "minecraft:air"))["action"]
    assert place["kind"] == "place" and place["target"] == TARGET
    return job, place


def test_confirm_durable_place_duplicate_ack_and_scoped_plan(client, session):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        data = draft()
        job, place = begin(client, executor, socket, data)
        url = f"{JOBS}/{job}"
        assert client.delete(url + SCOPE).status_code == 409
        assert raw_tick(socket, bound_job=job)["action"] is None, "Never replay an armed action"
        response = tick(socket, bound_job=job, result=outcome(place, "minecraft:stone"))
        assert response["ack"] == receipt(place) and not response["active"]
        assert tick(socket, result=outcome(place, "minecraft:stone"))["ack"] == receipt(place)
        summary = client.get(JOBS + SCOPE).json()[0]
        assert summary["placed"] == 1 and summary["status"] == "completed"
        assert client.get(f"{JOBS}/{job}/plan" + SCOPE).json()["blocks"] == data["blocks"]
        assert client.get(f"{JOBS}/{job}/plan?world_id=1&dimension=minecraft:the_nether").status_code == 404
        assert session.exec(select(Block).filter_by(**TARGET)).one().name == "minecraft:stone"
        # A lost HTTP response followed by retry cannot create another Build.
        retry = build_post(client, executor, socket, JOBS, data)
        assert retry.status_code == 200 and retry.json()["id"] == job
        assert len(client.get(JOBS + SCOPE).json()) == 1

        assert client.delete(url + "?world_id=1&dimension=minecraft:the_nether").status_code == 404
        assert client.delete(url + SCOPE).status_code == 204
        assert client.get(JOBS + SCOPE).json() == []
        assert client.get(url + "/plan" + SCOPE).status_code == 404
        assert client.patch(url + SCOPE, json={"name": "Saved again"}).status_code == 404
        assert tick(socket, result=outcome(place, "minecraft:stone"))["ack"] == receipt(place)
        assert build_post(client, executor, socket, JOBS, data).status_code == 409
        assert client.get(JOBS + SCOPE).json() == []


def test_rename_running_build_preserves_plan_and_retry_identity(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        data = draft(name="East wall")
        created = build_post(client, executor, socket, JOBS, data)
        assert created.status_code == 200, created.text
        job = created.json()
        assert job["name"] == "East wall"
        url = f"{JOBS}/{job['id']}"
        assert client.patch(url + SCOPE, json={"name": "  Outer wall  "}).json() == (
            job | {"name": "Outer wall"}
        )
        assert client.patch(url + SCOPE, json={"name": "   "}).status_code == 422
        assert client.get(url + "/plan" + SCOPE).json()["blocks"] == data["blocks"]
        retry = build_post(client, executor, socket, JOBS, data)
        assert retry.json()["name"] == "Outer wall"


def test_build_available_materials_before_supply_pause_and_resume(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        data = draft(blocks=[
            {**TARGET, "block_type": "minecraft:stone"},
            {**HOME, "y": 64, "block_type": "minecraft:glass"},
        ])
        inventory = {"1": {"name": "minecraft:stone", "count": 1},
                     "2": {"name": "minecraft:glass", "count": 1}}
        created = build_post(client, executor, socket, JOBS, data, inventory=inventory)
        assert created.status_code == 200, created.text
        job = created.json()["id"]
        inspect = tick(socket, bound_job=job)["action"]
        place = tick(socket, bound_job=job, result=outcome(inspect, "minecraft:air"))["action"]
        # Glass disappeared after confirmation, but stone is still placed first.
        response = tick(socket, bound_job=job, inventory={},
                        result=outcome(place, "minecraft:stone"))
        assert response["action"] is None
        summary = client.get(JOBS + SCOPE).json()[0]
        assert summary["status"] == "paused" and summary["placed"] == 1
        assert "supplies" in summary["reason"]
        resumed = build_post(client, executor, socket, f"{JOBS}/{job}/control",
                             {"action": "resume"}, bound_job=job, inventory=inventory)
        assert resumed.status_code == 200
        inspect = tick(socket, bound_job=job, inventory=inventory)["action"]
        assert inspect["kind"] == "inspect" and inspect["target"]["y"] == 64


def test_occupied_target_never_replaced(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        created = build_post(client, executor, socket, JOBS, draft()).json()
        inspect = tick(socket, bound_job=created["id"])["action"]
        response = tick(socket, bound_job=created["id"],
                        result=outcome(inspect, "minecraft:chest"))
        assert response["action"] is None
        summary = client.get(JOBS + SCOPE).json()[0]
        assert summary["status"] == "paused" and summary["placed"] == 0
        assert "occupied" in summary["reason"]


def test_restart_uncertain_place_is_fenced_not_replayed(client, session):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job, place = begin(client, executor, socket)
        recover_builds(session.get_bind())
        state = tick(socket, bound_job=job, result=outcome(place, None, "uncertain"))
        assert state["action"] is None and state["quiesce"]["sequence"] == place["sequence"]
        assert "ack" not in state
        resumed = build_post(client, executor, socket, f"{JOBS}/{job}/control",
                             {"action": "resume"}, bound_job=job)
        assert resumed.status_code == 409
        assert client.post(f"{JOBS}/{job}/control" + SCOPE,
                           json={"action": "cancel"}).json()["status"] == "cancelling"
        cancelled = tick(socket, bound_job=job, quiescent_for=f"{place['job_token']}:{place['sequence']}")
        assert not cancelled["active"] and cancelled["action"] is None
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "cancelled"
        action = session.get(BuildAction, (job, place["sequence"]))
        assert action.armed and action.status == "failed"


def test_update_required_and_validation(client):
    with device_connect(client, 77) as socket:
        register(socket, build_control=None)
        response = client.post(JOBS + SCOPE, json=draft())
        assert response.status_code == 409 and "Update" in response.text
    bad = draft(blocks=[{**TARGET, "block_type": "minecraft:water_bucket"}])
    assert client.post(JOBS + SCOPE, json=bad).status_code == 422
    duplicate = draft()
    duplicate["blocks"] *= 2
    assert client.post(JOBS + SCOPE, json=duplicate).status_code == 422


def test_device_pose_busy_and_exploration_rechecked(client, session):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        for live, message in [
            ({"pose": POSE | {"x": -6}}, "pose changed"),
            ({"available": False}, "busy"),
        ]:
            response = build_post(client, executor, socket, JOBS, draft(), **live)
            assert response.status_code == 409 and message in response.text
        session.add(ExplorationJob(
            computer_id=77, status="running", org_id=1, owner_id=1, world_id=1,
            dimension="minecraft:overworld", home_x=-7, home_y=63, home_z=0,
        ))
        session.commit()
        response = build_post(client, executor, socket, JOBS, draft())
        assert response.status_code == 409 and "exploration" in response.text
        assert session.exec(select(BuildJob)).first() is None


def test_depleted_inventory_does_not_discard_a_confirmed_draft(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        created = build_post(client, executor, socket, JOBS, draft(), inventory={})
        assert created.status_code == 200, created.text
        assert tick(socket, bound_job=created.json()["id"], inventory={})["action"] is None
        job = client.get(JOBS + SCOPE).json()[0]
        assert job["placed"] == 0
        assert job["status"] == "paused"
        assert "supplies" in job["reason"]


def test_paused_build_reserves_turtle_against_mine_and_autonomous_exploration(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, mining_control=1)
        created = build_post(client, executor, socket, JOBS, draft(), inventory={})
        assert created.status_code == 200, created.text
        tick(socket, bound_job=created.json()["id"], inventory={})
        candidate = client.get("/api/v1/mining/turtles" + SCOPE).json()[0]
        assert not candidate["ready"] and "Build" in candidate["reason"]

        authorization = dict(socket.scope["headers"])[b"authorization"].decode()
        response = client.post(
            "/api/v1/device/exploration",
            headers={"Authorization": authorization},
            json=exploration_payload(pose=POSE),
        )
        assert response.status_code == 409 and "reserved for Build" in response.text


def test_navigation_rechecks_air_and_never_emits_dig(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        target = TARGET | {"z": -2}
        created = build_post(client, executor, socket, JOBS,
                             draft(blocks=[{**target, "block_type": "minecraft:stone"}]))
        assert created.status_code == 200, created.text
        job = created.json()["id"]
        inspect = tick(socket, bound_job=job)["action"]
        assert inspect["kind"] == "inspect" and inspect["target"] == TARGET
        move = tick(socket, bound_job=job, result=outcome(inspect, "minecraft:air"))["action"]
        assert move["kind"] == "move" and move["target"] == TARGET
        pose = POSE | {"z": -1}
        inspect_target = tick(socket, bound_job=job, pose=pose,
                              result=outcome(move, "minecraft:air", pose=pose))["action"]
        assert inspect_target["kind"] == "inspect" and inspect_target["target"] == target
        place = tick(socket, bound_job=job, pose=pose,
                     result=outcome(inspect_target, "minecraft:air", pose=pose))["action"]
        assert place["kind"] == "place" and place["target"] == target
        done = tick(socket, bound_job=job, pose=pose,
                    result=outcome(place, "minecraft:stone", pose=pose))
        assert done["action"] is None
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "completed"


def test_material_race_defers_cell_but_builds_other_feasible_materials(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        inventory = {"1": {"name": "minecraft:stone", "count": 1},
                     "2": {"name": "minecraft:glass", "count": 1}}
        data = draft(blocks=[
            {**TARGET, "block_type": "minecraft:stone"},
            {**HOME, "y": 64, "block_type": "minecraft:glass"},
        ])
        created = build_post(client, executor, socket, JOBS, data, inventory=inventory)
        job = created.json()["id"]
        inspect = tick(socket, bound_job=job, inventory=inventory)["action"]
        place = tick(socket, bound_job=job, inventory=inventory,
                     result=outcome(inspect, "minecraft:air"))["action"]
        inventory.pop("1")
        inspect_other = tick(socket, bound_job=job, inventory=inventory,
                             result=outcome(place, "minecraft:air", "blocked"))["action"]
        assert inspect_other["kind"] == "inspect" and inspect_other["target"]["y"] == 64
        place_other = tick(socket, bound_job=job, inventory=inventory,
                           result=outcome(inspect_other, "minecraft:air"))["action"]
        assert place_other["kind"] == "place" and place_other["block_type"] == "minecraft:glass"
        done = tick(socket, bound_job=job, inventory={},
                    result=outcome(place_other, "minecraft:glass"))
        assert done["action"] is None
        summary = client.get(JOBS + SCOPE).json()[0]
        assert summary["placed"] == 1 and summary["status"] == "paused"
        assert "supplies" in summary["reason"]


def test_build_reserves_pose_and_deletion_then_removes_finished_rows(client, session):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job, place = begin(client, executor, socket)
        assert client.put("/api/v1/computers/77" + SCOPE,
                            json={"x": -8}).status_code == 409
        # This fixture deliberately reuses one Session across browser requests;
        # production's dependency closes/rolls back it after every rejection.
        session.rollback()
        assert client.delete("/api/v1/computers/77" + SCOPE).status_code == 409
        session.rollback()
        tick(socket, bound_job=job, result=outcome(place, "minecraft:stone"))
    assert client.delete("/api/v1/computers/77" + SCOPE).status_code == 204
    assert session.get(BuildJob, job) is None
    assert session.exec(select(BuildAction).where(BuildAction.job_id == job)).first() is None
