from concurrent.futures import ThreadPoolExecutor

import pytest

from app.core.rate_limits import rate_limits
from app.models.blocks import Block
from app.models.mining import MineJob
from app.schemas.mining_quarry import QuarryProgress
from app.services.mine_planner import HEADINGS, neighbors
from tests.api.test_mining import JOBS, SCOPE, mine_post, register, result, tick
from tests.api.test_mining import configured as configured
from tests.auth_helpers import device_connect

QUARRY = "/api/v1/mining/quarry/jobs"
AIR = "minecraft:air"
ORE = "minecraft:iron_ore"
HOME = {"x": -16, "y": 64, "z": 0}
POSE = HOME | {"direction": "south"}
pytestmark = pytest.mark.usefixtures("configured")


def coordinates(point):
    return point["x"], point["y"], point["z"]


def draft(computer_id=77, *, policy=None, layers=(62, 63), runs=None):
    geometry = (
        {"chunks": [{"x": -1, "z": 0}], "min_y": layers[0], "max_y": layers[1]}
        if runs is None
        else {"runs": runs}
    )
    return {
        "computer_id": computer_id,
        "expected_home": HOME,
        "plan": {
            **geometry,
            "block_policy": policy or {},
        },
    }


def start_quarry(client, executor, socket, **options):
    register(socket, **POSE)
    confirmed = mine_post(client, executor, socket, QUARRY, draft(**options), pose=POSE)
    assert confirmed.status_code == 200, confirmed.text
    job = confirmed.json()
    assert job["status"] == "paused" and job["kind"] == "quarry"
    assert tick(socket, pose=POSE)["action"] is None
    control = f"{JOBS}/{job['id']}/control"
    resumed = mine_post(
        client,
        executor,
        socket,
        control,
        {"action": "resume"},
        pose=POSE,
        bound_job=job["id"],
    )
    assert resumed.status_code == 200 and resumed.json()["status"] == "running"
    return job, control


@pytest.mark.parametrize("exact", [False, True])
def test_checked_quarry_sweeps_top_down_and_returns_home(
    client, session, monkeypatch, exact
):
    # Drive a whole two-layer job without sleeping for the real turtle frame budget.
    monkeypatch.setattr(rate_limits, "consume", lambda *_, **__: None)
    top, bottom = (-16, 63, 0), (-16, 62, 0)
    chest, excluded = (-16, 63, 1), (-16, 63, 2)
    off_volume = (-15 if exact else -17, 63, 0)
    world = {
        top: "minecraft:grass_block",
        bottom: ORE,
        chest: "minecraft:chest",
        excluded: "minecraft:stone",
        off_volume: ORE,
    }
    runs = (
        [
            {"y": y, "z": z, "min_x": -16, "max_x": -16}
            for y, z in [(62, 0), (63, 0), (63, 1), (63, 2)]
        ]
        if exact
        else None
    )
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        job, _ = start_quarry(
            client,
            executor,
            socket,
            policy={"include": [], "exclude": ["minecraft:stone"]},
            runs=runs,
        )
        total = 4 if exact else 512
        assert job["total"] == total
        identifier = job["id"]
        region = client.get(f"{JOBS}/{identifier}/region" + SCOPE)
        assert region.status_code == 200
        assert region.json()["runs"] == (
            runs
            if exact
            else [
                {"y": y, "z": z, "min_x": -16, "max_x": -1}
                for y in (62, 63)
                for z in range(16)
            ]
        )
        assert client.get(f"{JOBS}/{identifier}/bounds" + SCOPE).json() == {
            "lower": {"x": -16, "y": 62, "z": 0},
            "upper": {"x": -16 if exact else -1, "y": 63, "z": 2 if exact else 15},
        }
        pose, acknowledged, digs = POSE, None, []
        for _ in range(4000):
            state = tick(socket, pose=pose, bound_job=identifier, result=acknowledged)
            if not state["active"]:
                break
            instruction = state["action"]
            acknowledged = None
            if not instruction:
                continue
            assert instruction["expected"] == pose
            kind = instruction["kind"]
            observed = None
            if kind in ("turn_right", "turn_left"):
                turn = 1 if kind == "turn_right" else -1
                pose = pose | {
                    "direction": HEADINGS[
                        (HEADINGS.index(pose["direction"]) + turn) % 4
                    ]
                }
            else:
                target = coordinates(instruction["target"])
                assert target in neighbors(coordinates(pose))
                observed = world.get(target, AIR)
                if kind == "move":
                    assert observed == AIR
                    pose = pose | instruction["target"]
                elif kind == "dig":
                    assert observed == instruction["block_type"] and observed != AIR
                    digs.append(target)
                    del world[target]
                    observed = AIR
            acknowledged = result(instruction, observed) | {"pose": pose}
        else:
            raise AssertionError("Quarry did not finish within the simulation budget")

        (summary,) = client.get(JOBS + SCOPE).json()
        assert summary["status"] == "completed", summary
        assert summary["kind"] == "quarry" and summary["mined"] == 2
        assert summary["skipped"] == total - 2 and coordinates(pose) == coordinates(
            HOME
        )
        assert digs == [top, bottom]
        assert world == {
            chest: "minecraft:chest",
            excluded: "minecraft:stone",
            off_volume: ORE,
        }
        row = session.get(MineJob, identifier)
        assert len(row.plan_json) < 400
        progress = QuarryProgress.model_validate_json(row.progress_json)
        assert (progress.clear, progress.protected, progress.cursor) == (
            total - 2,
            2,
            total,
        )
        assert "0 unresolved" in summary["reason"]


def test_mine_and_quarry_share_reservation_through_cancellation(client):
    second_pose = {"x": -15, "y": 64, "z": 0, "direction": "south"}
    with (
        device_connect(client, 77) as socket,
        device_connect(client, 78) as second,
        ThreadPoolExecutor() as executor,
    ):
        register(second, **second_pose)
        job, control = start_quarry(client, executor, socket, layers=(63, 63))
        identifier = job["id"]
        inspect = tick(socket, bound_job=identifier, pose=POSE)["action"]
        assert inspect["kind"] == "inspect"
        assert inspect["target"] == {"x": -16, "y": 63, "z": 0}
        assert (
            client.post(control + SCOPE, json={"action": "cancel"}).json()["status"]
            == "cancelling"
        )

        target = inspect["target"]
        mine = {
            "computer_id": 78,
            "expected_home": {key: second_pose[key] for key in HOME},
            "selection": {"cuboids": [{"lower": target, "upper": target}]},
        }
        conflict = mine_post(client, executor, second, JOBS, mine, pose=second_pose)
        assert conflict.status_code == 409 and "overlaps" in conflict.text
        tick(
            socket,
            pose=POSE,
            bound_job=identifier,
            result=result(inspect, None, "stopped") | {"pose": POSE},
        )
        accepted = mine_post(client, executor, second, JOBS, mine, pose=second_pose)
        assert accepted.status_code == 200 and accepted.json()["kind"] == "mine"
        assert (
            next(
                row
                for row in client.get(JOBS + SCOPE).json()
                if row["id"] == identifier
            )["status"]
            == "cancelled"
        )
        reverse = mine_post(
            client, executor, socket, QUARRY, draft(layers=(63, 63)), pose=POSE
        )
        assert reverse.status_code == 409 and "overlaps" in reverse.text


def test_quarry_rejects_protected_inclusions(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, **POSE)
        blocked = mine_post(
            client,
            executor,
            socket,
            QUARRY,
            draft(policy={"include": ["minecraft:chest"], "exclude": []}),
            pose=POSE,
        )
        assert blocked.status_code == 422 and "protected Quarry block" in blocked.text
        assert client.get(JOBS + SCOPE).json() == []


def test_simultaneous_mine_and_quarry_confirmation_grant_one_scope(client):
    second_pose = {"x": -15, "y": 64, "z": 0, "direction": "south"}
    target = {"x": -16, "y": 63, "z": 0}
    mine = {
        "computer_id": 78,
        "expected_home": {key: second_pose[key] for key in HOME},
        "selection": {"cuboids": [{"lower": target, "upper": target}]},
    }
    with (
        device_connect(client, 77) as first,
        device_connect(client, 78) as second,
        ThreadPoolExecutor(max_workers=2) as executor,
    ):
        register(first, **POSE)
        register(second, **second_pose)
        quarry_future = executor.submit(client.post, QUARRY + SCOPE, json=draft())
        quarry_probe = first.receive_json()
        # Keep both confirmations in flight, but don't run their synchronous
        # auth dependencies concurrently on the fixture's shared Session.
        mine_future = executor.submit(client.post, JOBS + SCOPE, json=mine)
        probes = [quarry_probe, second.receive_json()]
        assert all(probe["message"] == "mine_probe" for probe in probes)
        tick(first, pose=POSE, probe=probes[0]["data"]["id"])
        tick(second, pose=second_pose, probe=probes[1]["data"]["id"])
        responses = (quarry_future.result(timeout=5), mine_future.result(timeout=5))
        assert sorted(response.status_code for response in responses) == [200, 409]
        assert (
            "overlaps"
            in next(
                response for response in responses if response.status_code == 409
            ).text
        )


def test_quarry_resume_rechecks_excavated_cell_without_digging_twice(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        job, control = start_quarry(client, executor, socket)
        identifier = job["id"]
        first = tick(socket, pose=POSE, bound_job=identifier)["action"]
        dig = tick(
            socket,
            pose=POSE,
            bound_job=identifier,
            result=result(first, ORE) | {"pose": POSE},
        )["action"]
        assert dig["kind"] == "dig"
        stopped = tick(
            socket,
            pose=POSE,
            bound_job=identifier,
            result=result(dig, "minecraft:water") | {"pose": POSE, "hazard": True},
        )
        assert not stopped["active"] and stopped["action"] is None
        (paused,) = client.get(JOBS + SCOPE).json()
        assert paused["mined"] == 1 and paused["skipped"] == 0
        assert "512 unresolved" in paused["reason"]
        updated = mine_post(
            client,
            executor,
            socket,
            control,
            {"action": "resume"},
            pose=POSE,
            bound_job=identifier,
        )
        assert updated.status_code == 200
        recheck = tick(socket, pose=POSE, bound_job=identifier)["action"]
        assert recheck["kind"] == "inspect" and recheck["target"] == dig["target"]
        state = tick(
            socket,
            pose=POSE,
            bound_job=identifier,
            result=result(recheck, ORE) | {"pose": POSE},
        )
        assert not state["active"] and state["action"] is None
        (paused,) = client.get(JOBS + SCOPE).json()
        assert paused["mined"] == 1 and "will not be dug again" in paused["reason"]


def test_confirmed_home_conflicts_with_other_job_scopes_in_both_directions(client):
    home = {"x": -16, "y": 63, "z": 0}
    target = home | {"z": -1}
    plan = {
        "computer_id": 77,
        "expected_home": home,
        "selection": {"cuboids": [{"lower": target, "upper": target}]},
    }
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        home_pose = home | {"direction": "north"}
        register(socket, **home_pose)
        assert (
            mine_post(client, executor, socket, JOBS, plan, pose=home_pose).status_code
            == 200
        )

    with device_connect(client, 78) as other, ThreadPoolExecutor() as executor:
        candidate = {"x": -15, "y": 64, "z": 0}
        pose = candidate | {"direction": "south"}
        register(other, **pose)
        quarry = draft(computer_id=78, layers=(63, 63)) | {"expected_home": candidate}
        reply = mine_post(client, executor, other, QUARRY, quarry, pose=pose)
        assert reply.status_code == 409 and "home overlaps" in reply.text
        pose = target | {"direction": "south"}
        register(other, **pose)
        quarry["expected_home"] = target
        assert (
            mine_post(
                client,
                executor,
                other,
                QUARRY,
                quarry,
                pose=pose,
            ).status_code
            == 409
        )


@pytest.mark.parametrize("exact", [False, True])
def test_quarry_previews_and_checks_reachable_top_layer_entry_away_from_first_corner(
    client, session, exact
):
    later_home = {"x": -2, "y": 64, "z": 0}
    later_pose = later_home | {"direction": "south"}
    later_target = later_home | {"y": 63}
    session.add_all(
        [
            Block(
                org_id=1,
                owner_id=1,
                world_id=1,
                x=-16,
                y=63,
                z=0,
                name="minecraft:bedrock",
            ),
            Block(
                org_id=1, owner_id=1, world_id=1, **later_target, name="minecraft:stone"
            ),
        ]
    )
    session.commit()
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, **later_pose)
        runs = (
            [
                {"y": 62, "z": 0, "min_x": -3, "max_x": -3},
                {"y": 63, "z": 0, "min_x": -16, "max_x": -16},
                {"y": 63, "z": 0, "min_x": -2, "max_x": -2},
            ]
            if exact
            else None
        )
        selection = draft(runs=runs) | {"expected_home": later_home}
        preview = mine_post(
            client,
            executor,
            socket,
            "/api/v1/mining/quarry/entry",
            selection,
            pose=later_pose,
        )
        assert preview.status_code == 200, preview.text
        assert preview.json()["entry"] == later_target
        assert "live verification required" in preview.json()["reason"]
        confirmed = mine_post(
            client, executor, socket, QUARRY, selection, pose=later_pose
        )
        assert confirmed.status_code == 200, confirmed.text
        identifier = confirmed.json()["id"]
        assert (
            mine_post(
                client,
                executor,
                socket,
                f"{JOBS}/{identifier}/control",
                {"action": "resume"},
                pose=later_pose,
            ).status_code
            == 200
        )
        check = tick(socket, bound_job=identifier, pose=later_pose)["action"]
        assert check["kind"] == "inspect" and check["target"] == later_target
        dig = tick(
            socket,
            bound_job=identifier,
            pose=later_pose,
            result=result(check, "minecraft:stone") | {"pose": later_pose},
        )["action"]
        assert dig["kind"] == "dig" and dig["target"] == later_target
        progress = QuarryProgress.model_validate_json(
            session.get(MineJob, identifier).progress_json
        )
        assert progress.start_offset == (1 if exact else (16 - 2) * 16)
        assert progress.cursor == 0


def test_quarry_preview_reports_unverified_when_no_mapped_approach_exists(client):
    far_home = {"x": 20, "y": 64, "z": 20}
    far_pose = far_home | {"direction": "north"}
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket, **far_pose)
        reply = mine_post(
            client,
            executor,
            socket,
            "/api/v1/mining/quarry/entry",
            draft() | {"expected_home": far_home},
            pose=far_pose,
        )
        assert reply.status_code == 200 and reply.json()["entry"] is None
        assert "unverified" in reply.json()["reason"]
