from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlmodel import select

from app.core.config import get_settings
from app.models.auth import Organisation, User
from app.models.blocks import Block
from app.models.mining import MineAction, MineActionStatus
from app.services.mine_runtime import recover_mines
from tests.auth_helpers import device_connect
from tests.conftest import TEST_HASH, TEST_PASSWORD

POSE = {"x": -7, "y": 63, "z": 0, "direction": "north"}
HOME = {axis: POSE[axis] for axis in ("x", "y", "z")}
TARGET = HOME | {"z": -1}
LOADER = "test:verified_loader"
JOBS = "/api/v1/mining/jobs"
SCOPE = "?world_id=1&dimension=minecraft:overworld"


@pytest.fixture
def configured(monkeypatch):
    monkeypatch.setattr(get_settings(), "mining_chunk_loaders", [LOADER])


def register(socket, **extra):
    socket.send_json(
        {
            "message": "register",
            "data": {**POSE, "program_status": "idle", "mining_control": 1, **extra},
        }
    )
    assert socket.receive_json()["message"] == "registered"


def receipt(instruction):
    return {
        key: instruction[key]
        for key in ("job_id", "sequence", "job_token", "action_token", "journal_id")
    }


def raw_tick(socket, **extra):
    socket.send_json(
        {
            "message": "mine_tick",
            "data": {
                "pose": POSE,
                "available": True,
                "fuel": 100,
                "free_slots": 4,
                "left": "minecraft:diamond_pickaxe",
                "right": LOADER,
                "right_locked": True,
                "journal_ok": True,
                "boot_id": "123:456",
                "journal_protocol": 2,
                "journal_id": "123:456:1",
                "receipt": getattr(socket, "_mine_receipt", None),
                **extra,
            },
        }
    )
    message = socket.receive_json()
    assert message["message"] == "mine_state", message
    return message["data"]


def tick(socket, **extra):
    """Drive the durable prepare handshake for normal simulator actions."""
    response = raw_tick(socket, **extra)
    pending = response.get("action")
    if pending and not pending["execute"]:
        socket._mine_receipt = receipt(pending)
        armed = raw_tick(
            socket, **(extra | {"result": None, "receipt": socket._mine_receipt})
        )
        assert armed["action"]["execute"] is True, armed
        return response | armed
    return response


def mine_post(client, executor, socket, path, data, **live):
    future = executor.submit(client.post, path + SCOPE, json=data)
    probe = socket.receive_json()
    assert probe["message"] == "mine_probe", probe
    tick(socket, probe=probe["data"]["id"], **live)
    return future.result(timeout=5)


def draft(computer_id=77, target=TARGET):
    return {
        "computer_id": computer_id,
        "expected_home": HOME,
        "selection": {"cuboids": [{"lower": target, "upper": target}]},
    }


def test_rename_mine_from_explorer_keeps_job_scope_and_state(client, configured):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        created = mine_post(client, executor, socket, JOBS, draft() | {"name": "East seam"})
        assert created.status_code == 200, created.text
        job = created.json()
        assert job["name"] == "East seam"
        url = f"{JOBS}/{job['id']}"
        assert client.patch(url + "?world_id=1&dimension=minecraft:the_nether",
                            json={"name": "Wrong world"}).status_code == 404
        renamed = client.patch(url + SCOPE, json={"name": " Lower seam "})
        assert renamed.status_code == 200, renamed.text
        assert renamed.json() == job | {"name": "Lower seam"}
        assert client.get(JOBS + SCOPE).json() == [renamed.json()]


def result(instruction, observed, status="ok"):
    return {
        **receipt(instruction),
        "status": status,
        "pose": POSE,
        "observed": observed,
    }


def begin(client, executor, socket, *, arm=True):
    created = mine_post(client, executor, socket, JOBS, draft())
    assert created.status_code == 200, created.text
    job = created.json()
    assert job["status"] == "paused" and job["home"] == HOME
    assert job["total"] == 1
    assert tick(socket)["action"] is None
    path = f"{JOBS}/{job['id']}/control"
    resumed = mine_post(
        client, executor, socket, path, {"action": "resume"}, bound_job=job["id"]
    )
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["status"] == "running"
    instruction = (tick if arm else raw_tick)(socket, bound_job=job["id"])["action"]
    assert instruction["kind"] == "inspect" and instruction["target"] == TARGET
    return job["id"], path, instruction


def test_acknowledged_dig_publishes_terrain_and_never_replays(
    client, session, configured
):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        assert tick(socket) == {"active": False}
        assert client.get("/api/v1/mining/turtles" + SCOPE).json() == [
            {"computer_id": 77, "ready": True, "reason": None}
        ]
        job, _, inspect = begin(client, executor, socket)
        url = f"{JOBS}/{job}"
        assert client.delete(url + SCOPE).status_code == 409
        region = client.get(f"{JOBS}/{job}/region" + SCOPE)
        assert region.status_code == 200
        assert region.json() == {
            "runs": [
                {
                    "y": TARGET["y"],
                    "z": TARGET["z"],
                    "min_x": TARGET["x"],
                    "max_x": TARGET["x"],
                }
            ]
        }
        missing = client.get(
            f"{JOBS}/{job}/region" + SCOPE.replace("overworld", "the_nether")
        )
        assert missing.status_code == 404
        instruction = tick(
            socket, bound_job=job, result=result(inspect, "minecraft:stone")
        )["action"]
        assert instruction["kind"] == "dig"
        assert instruction["target"] == TARGET
        assert instruction["block_type"] == "minecraft:stone"
        assert tick(socket, bound_job=job)["action"] is None
        ack = result(instruction, "minecraft:air")
        completed = tick(socket, bound_job=job, result=ack)
        assert completed["action"] is None
        assert completed["ack"]["sequence"] == instruction["sequence"]
        assert tick(socket, bound_job=job, result=ack)["ack"] == completed["ack"]
        summary = client.get(JOBS + SCOPE).json()[0]
        assert summary["status"] == "completed" and summary["mined"] == 1
        assert client.get(url + "/region" + SCOPE).json() == {"runs": []}
        assert client.get(url + "/bounds" + SCOPE).json() == {"lower": TARGET, "upper": TARGET}
        assert client.get(url + "/bounds" + SCOPE.replace("overworld", "the_nether")).status_code == 404
        observed = session.exec(select(Block).filter_by(**TARGET)).one()
        assert observed.name == "minecraft:air"
        assert (
            session.get(MineAction, (job, instruction["sequence"])).status
            == MineActionStatus.SUCCEEDED
        )
        assert client.delete(url + SCOPE.replace("overworld", "the_nether")).status_code == 404
        assert client.delete(url + SCOPE).status_code == 204
        assert client.get(JOBS + SCOPE).json() == []
        assert client.get(url + "/region" + SCOPE).status_code == 404
        assert client.get(url + "/bounds" + SCOPE).status_code == 404
        assert client.post(url + "/control" + SCOPE, json={"action": "resume"}).status_code == 404
        assert tick(socket, result=ack)["ack"] == completed["ack"]


def test_cancel_retains_reservations_and_rejects_unproven_outcome(client, configured):
    with (
        device_connect(client, 77) as socket,
        device_connect(client, 78) as second,
        ThreadPoolExecutor() as executor,
    ):
        register(socket)
        register(second, x=-8)
        job, path, inspect = begin(client, executor, socket)
        dig = tick(socket, bound_job=job, result=result(inspect, "minecraft:stone"))[
            "action"
        ]
        assert dig["kind"] == "dig"
        assert (
            client.post(path + SCOPE, json={"action": "cancel"}).json()["status"]
            == "cancelling"
        )
        uncertain = tick(
            socket, bound_job=job, result=result(dig, "minecraft:air", "uncertain")
        )
        assert (
            uncertain["active"] and not uncertain["action"] and "ack" not in uncertain
        )
        rejected = mine_post(
            client,
            executor,
            second,
            JOBS,
            draft(78) | {"expected_home": HOME | {"x": -8}},
            pose=POSE | {"x": -8},
        )
        assert rejected.status_code == 409 and "overlaps" in rejected.text
        assert (
            client.post(
                "/api/v1/computers/77/equipment-lock" + SCOPE,
                json={"side": "right", "locked": False},
            ).status_code
            == 409
        )
        assert client.get(JOBS + SCOPE).json()[0]["mined"] == 0
        settled = tick(socket, bound_job=job, result=result(dig, "minecraft:air"))
        assert settled["ack"]["sequence"] == dig["sequence"] and not settled["active"]
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "cancelled"
        allowed = mine_post(
            client,
            executor,
            second,
            JOBS,
            draft(78) | {"expected_home": HOME | {"x": -8}},
            pose=POSE | {"x": -8},
        )
        assert allowed.status_code == 200, allowed.text


def test_fresh_checks_and_stop_before_dig(client, configured):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        response = mine_post(
            client, executor, socket, JOBS, draft(), right_locked=False
        )
        assert response.status_code == 409 and "locked chunk loader" in response.text
        response = mine_post(
            client, executor, socket, JOBS, draft(), pose=POSE | {"x": -6}
        )
        assert response.status_code == 409 and "pose changed" in response.text
        assert client.get(JOBS + SCOPE).json() == []
        job, path, inspect = begin(client, executor, socket)
        stopped = tick(
            socket,
            bound_job=job,
            stop_job=job,
            stop_run=inspect["run_id"],
            result=result(inspect, "minecraft:stone"),
        )
        assert not stopped["active"] and stopped["action"] is None
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "paused"
        response = mine_post(
            client, executor, socket, path, {"action": "resume"}, right_locked=False
        )
        assert response.status_code == 409
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "paused"


def test_inventory_return_uses_only_inspected_air(client, configured):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        distant = TARGET | {"z": -2}
        job = mine_post(client, executor, socket, JOBS, draft(target=distant)).json()
        identifier = job["id"]
        path = f"{JOBS}/{identifier}/control"
        assert (
            mine_post(client, executor, socket, path, {"action": "resume"}).status_code
            == 200
        )
        first = tick(socket, bound_job=identifier)["action"]
        assert first["kind"] == "inspect" and first["target"] == TARGET
        move = tick(
            socket, bound_job=identifier, result=result(first, "minecraft:air")
        )["action"]
        assert move["kind"] == "move" and move["target"] == TARGET
        away = POSE | TARGET
        turn = tick(
            socket,
            bound_job=identifier,
            pose=away,
            free_slots=1,
            result=result(move, "minecraft:air") | {"pose": away},
        )["action"]
        for direction in ("east", "south"):
            assert turn["kind"] == "turn_right"
            away = away | {"direction": direction}
            turn = tick(
                socket,
                bound_job=identifier,
                pose=away,
                free_slots=1,
                result=result(turn, None) | {"pose": away},
            )["action"]
        assert turn["kind"] == "move" and turn["target"] == HOME
        arrived = POSE | {"direction": "south"}
        assert (
            tick(
                socket,
                bound_job=identifier,
                pose=arrived,
                free_slots=1,
                result=result(turn, "minecraft:air") | {"pose": arrived},
            )["action"]
            is None
        )
        (summary,) = client.get(JOBS + SCOPE).json()
        assert summary["status"] == "servicing" and summary["mined"] == 0


@pytest.mark.parametrize("status", ["blocked", "stopped"])
def test_blocked_return_reinspects_the_old_trail_after_resume(
    client, configured, status
):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job = mine_post(
            client, executor, socket, JOBS, draft(target=TARGET | {"z": -2})
        ).json()["id"]
        path = f"{JOBS}/{job}/control"
        assert (
            mine_post(client, executor, socket, path, {"action": "resume"}).status_code
            == 200
        )
        first = tick(socket, bound_job=job)["action"]
        move = tick(socket, bound_job=job, result=result(first, "minecraft:air"))[
            "action"
        ]
        away = POSE | TARGET
        step = tick(
            socket,
            bound_job=job,
            pose=away,
            free_slots=1,
            result=result(move, "minecraft:air") | {"pose": away},
        )["action"]
        for direction in ("east", "south"):
            assert step["kind"] == "turn_right"
            away = away | {"direction": direction}
            step = tick(
                socket,
                bound_job=job,
                pose=away,
                free_slots=1,
                result=result(step, None) | {"pose": away},
            )["action"]
        assert step["kind"] == "move" and step["target"] == HOME
        assert not tick(
            socket,
            bound_job=job,
            pose=away,
            result=result(step, "minecraft:stone", status)
            | {
                "pose": away,
                "unexecuted": "before_native" if status == "stopped" else None,
            },
        )["active"]
        assert (
            mine_post(
                client, executor, socket, path, {"action": "resume"}, pose=away
            ).status_code
            == 200
        )
        no_fuel = tick(socket, bound_job=job, pose=away, fuel=0)
        assert not no_fuel["active"] and no_fuel["action"] is None
        assert "Insufficient fuel" in client.get(JOBS + SCOPE).json()[0]["reason"]
        for terrain in ("minecraft:stone", "minecraft:air"):
            assert (
                mine_post(
                    client,
                    executor,
                    socket,
                    path,
                    {"action": "resume"},
                    pose=away,
                ).status_code
                == 200
            )
            check = tick(socket, bound_job=job, pose=away)["action"]
            assert (
                check["kind"] == "inspect"
                and check["return_check"]
                and check["target"] == HOME
                and check["expected"] == away
            )
            response = tick(
                socket,
                bound_job=job,
                pose=away,
                result=result(check, terrain) | {"pose": away},
            )
            if terrain == "minecraft:stone":
                assert not response["active"] and response["action"] is None
        move = response["action"]
        assert move["kind"] == "move" and move["target"] == HOME
        home_pose = POSE | {"direction": "south"}
        tick(
            socket,
            bound_job=job,
            pose=home_pose,
            result=result(move, "minecraft:air") | {"pose": home_pose},
        )
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "running"


def test_stale_uncertain_packet_does_not_replace_read_only_evidence(client, configured):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job, _, inspect = begin(client, executor, socket)
        dig = tick(socket, bound_job=job, result=result(inspect, "minecraft:stone"))[
            "action"
        ]
        stale = result(dig, None, "uncertain")
        raw_tick(socket, bound_job=job, result=stale)
        evidence = stale | {"observed": "minecraft:air", "rechecked": True}
        for report in (evidence, stale, evidence):
            state = raw_tick(socket, bound_job=job, result=report)
            assert state["active"] and state["action"] is None and "ack" not in state
            persisted = client.get(f"{JOBS}/{job}/reconcile" + SCOPE).json()
            assert persisted["evidence"]["observed"] == "minecraft:air"
            assert persisted["evidence"]["rechecked"] is True


def test_unconfigured_server_cannot_start_mining(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        reply = mine_post(client, executor, socket, JOBS, draft())
        assert (
            reply.status_code == 409
            and "No supported chunk loader configured" in reply.text
        )
        assert client.get(JOBS + SCOPE).json() == []


def test_shared_manual_control_does_not_allow_confirmation_or_renaming(client, session, configured):
    org = session.get(Organisation, 1)
    org.share_turtles = org.share_control = True
    session.add(User(org_id=1, username="shared-operator", password_hash=TEST_HASH))
    session.commit()
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        created = mine_post(client, executor, socket, JOBS, draft())
        assert created.status_code == 200, created.text
        job_id = created.json()["id"]
        auth = client.post(
            "/api/v1/auth/login",
            json={
                "username": "shared-operator",
                "password": TEST_PASSWORD,
            },
        )
        assert auth.status_code == 200
        client.headers["X-CSRF-Token"] = client.cookies["cc_csrf"]
        reply = client.post(JOBS + SCOPE, json=draft())
        assert reply.status_code == 403
        assert client.patch(f"{JOBS}/{job_id}" + SCOPE, json={"name": "Unauthorized"}).status_code == 403
        (readiness,) = client.get("/api/v1/mining/turtles" + SCOPE).json()
        assert not readiness["ready"] and "administrator" in readiness["reason"]


def test_restart_requires_resume_and_recovers_a_persisted_native_result(
    client, session, configured
):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job, path, inspect = begin(client, executor, socket)
        dig = tick(socket, bound_job=job, result=result(inspect, "minecraft:stone"))[
            "action"
        ]
        recover_mines(session.get_bind())
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "paused"
        assert session.get(MineAction, (job, dig["sequence"])).status == (
            MineActionStatus.UNCERTAIN
        )
        assert tick(socket, bound_job=job)["action"] is None
        ack = tick(socket, bound_job=job, result=result(dig, "minecraft:air"))
        assert ack["ack"]["sequence"] == dig["sequence"] and ack["action"] is None
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "paused"
        assert (
            mine_post(
                client, executor, socket, path, {"action": "resume"}, bound_job=job
            ).status_code
            == 200
        )
        assert tick(socket, bound_job=job)["action"] is None
        (summary,) = client.get(JOBS + SCOPE).json()
        assert summary["status"] == "completed" and summary["mined"] == 1


@pytest.mark.parametrize("prepared_locally", [False, True])
def test_reboot_of_unarmed_action_checks_the_durable_receipt(
    client, configured, prepared_locally
):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job, path, inspect = begin(client, executor, socket, arm=False)
        assert inspect["execute"] is False
        assert (
            client.post(path + SCOPE, json={"action": "cancel"}).json()["status"]
            == "cancelling"
        )
    with device_connect(client, 77) as socket:
        register(socket)
        lost = raw_tick(socket, bound_job=job, journal_id="987:654", boot_id="987:654")
        assert lost["active"] and lost["reconcile"] is None and lost["action"] is None
        recovery = raw_tick(
            socket,
            bound_job=job,
            boot_id="987:654",
            receipt=receipt(inspect) if prepared_locally else None,
        )["reconcile"]
        assert recovery == (receipt(inspect) | {"previous": None, "armed": False})
        settled = tick(socket, bound_job=job, result=result(inspect, None, "stopped"))
        assert settled["ack"]["sequence"] == inspect["sequence"]
        assert client.get(JOBS + SCOPE).json()[0]["status"] == "cancelled"


def test_armed_dig_with_lost_journal_requires_quiescent_operator_abandonment(
    client, session, configured
):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        job, control, inspect = begin(client, executor, socket)
        dig = tick(socket, bound_job=job, result=result(inspect, "minecraft:stone"))[
            "action"
        ]
        assert dig["execute"] and dig["kind"] == "dig"
        recover_mines(session.get_bind())
        rebooted = raw_tick(socket, bound_job=job, journal_id="987:654", receipt=None)
        assert (
            rebooted["active"]
            and rebooted["reconcile"] is None
            and not rebooted["action"]
        )
        recovery_path = f"{JOBS}/{job}/reconcile"
        evidence = client.get(recovery_path + SCOPE).json()
        assert evidence["target"] == TARGET
        assert rebooted["quiesce"] == {
            "job_token": evidence["job_token"],
            "sequence": evidence["sequence"],
        }
        fence = f"{evidence['job_token']}:{evidence['sequence']}"
        decision = {
            key: evidence[key] for key in ("job_token", "action_token", "sequence")
        } | {"abandon": True}
        blocked = mine_post(
            client,
            executor,
            socket,
            recovery_path,
            decision,
            journal_id="987:654",
            receipt=None,
            available=False,
            quiescent_for=fence,
        )
        assert blocked.status_code == 409 and "quiescent" in blocked.text
        assert (
            mine_post(
                client,
                executor,
                socket,
                recovery_path,
                decision,
                journal_id="987:654",
                receipt=None,
                quiescent_for=fence,
            ).status_code
            == 200
        )
        assert (
            mine_post(
                client,
                executor,
                socket,
                control,
                {"action": "resume"},
                journal_id="987:654",
                receipt=None,
            ).status_code
            == 200
        )
        state = raw_tick(socket, bound_job=job, journal_id="987:654", receipt=None)
        assert not state["active"] and not state["action"]
        (summary,) = client.get(JOBS + SCOPE).json()
    assert (
        summary["status"] == "completed"
        and summary["mined"] == 0
        and summary["skipped"] == 1
    )


def test_legacy_public_id_reuse_never_admits_a_previous_job_receipt(client, configured):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        old_job, _, old_action = begin(client, executor, socket)
        old_result = result(old_action, "minecraft:air")
        assert tick(socket, bound_job=old_job, result=old_result)["ack"]
    assert client.delete("/api/v1/computers/77" + SCOPE).status_code == 204
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        socket._mine_receipt = receipt(old_action)
        new_job, _, new_action = begin(client, executor, socket)
        assert new_job == old_job and new_action["sequence"] == old_action["sequence"]
        assert new_action["job_token"] != old_action["job_token"]
        stale = raw_tick(socket, bound_job=new_job, result=old_result)
        assert stale["active"] and stale["action"] is None and "ack" not in stale
        assert tick(
            socket, bound_job=new_job, result=result(new_action, "minecraft:air")
        )["ack"]
