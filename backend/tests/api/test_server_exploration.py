import pytest

from app.core.config import get_settings
from app.core.security import digest
from app.models.auth import DeviceCredential
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.exploration import ExplorationJob, ExplorationScan, ExplorationVisit
from app.models.turtle_logs import TurtleLog
from app.schemas.block import BlockCreate
from app.services.observations import store_observations
from sqlmodel import select


POSE = {"x": 0, "y": 63, "z": 0, "direction": "north"}


def device(session, identifier=81):
    session.add(
        Computer(id=identifier, org_id=1, owner_id=1, world_id=1, type="turtle", **POSE)
    )
    secret = "exploration-test-secret-" + str(identifier)
    session.add(DeviceCredential(computer_id=identifier, token_hash=digest(secret)))
    session.commit()
    return {"Authorization": "Bearer " + secret}


def payload(op="start", sequence=0, run="run-1", **extra):
    return {
        "op": op,
        "run": run,
        "sequence": sequence,
        "pose": POSE,
        "fuel": 1000,
        **extra,
    }


def observations(pose):
    return [
        {
            "x": pose["x"] + x,
            "y": pose["y"] + y,
            "z": pose["z"] + z,
            "name": "minecraft:stone" if y == -1 else "minecraft:air",
        }
        for x, y, z in (
            (1, 0, 0),
            (-1, 0, 0),
            (0, 1, 0),
            (0, -1, 0),
            (0, 0, 1),
            (0, 0, -1),
        )
    ]


def call(client, headers, data):
    response = client.post("/api/v1/device/exploration", headers=headers, json=data)
    assert response.status_code == 200, response.text
    return response.json()


def ready(client, headers):
    start = call(client, headers, payload())
    assert start["needs_import"] and start["command"] is None
    imported = call(client, headers, payload("import", 1, final=True))
    assert imported["command"]["kind"] == "survey"
    return imported


def test_geo_scan_batches_fill_unknown_blocks_and_reserve_planner_capacity(
    client, session, monkeypatch
):
    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: 0.0)
    headers = device(session)
    command = ready(client, headers)["command"]
    assert command["geo_fuel"] == 1000 - get_settings().exploration_fuel_reserve - 2
    session.add(
        Block(
            org_id=1,
            owner_id=1,
            world_id=1,
            x=8,
            y=63,
            z=0,
            name="minecraft:oak_stairs",
            direction="west",
        )
    )
    session.commit()
    path = "/api/v1/device/exploration/scan"
    center = {axis: POSE[axis] for axis in ("x", "y", "z")}
    rows = [{**center, "x": x, "name": "minecraft:stone"} for x in range(8, 14)]
    batch = {"run": "run-1", "center": center, "radius": 16, "observations": rows}
    assert client.post(path, json=batch).status_code == 401
    for invalid in [
        {"run": "superseded"},
        {"center": {**center, "x": 1}},
    ]:
        assert (
            client.post(path, headers=headers, json=batch | invalid).status_code == 409
        )
    for invalid in [
        {"observations": [rows[0], rows[0]]},
        {"observations": [rows[0] | {"x": 17}]},
        {"observations": [rows[0] | {"name": "minecraft:air"}]},
        {"observations": [rows[0] | {"state": {"open": True}}]},
    ]:
        assert (
            client.post(path, headers=headers, json=batch | invalid).status_code == 422
        )

    result = client.post(path, headers=headers, json=batch)
    assert result.status_code == 200, result.text
    assert result.json() == {"accepted": 4}
    assert client.post(path, headers=headers, json=batch).status_code == 429
    session.expire_all()
    known = session.exec(select(Block).where(Block.x == 8)).one()
    assert (known.name, known.direction) == ("minecraft:oak_stairs", "west")
    assert list(session.exec(select(Block.x).where(Block.x > 8).order_by(Block.x))) == [
        9,
        10,
        11,
    ]
    report = payload(
        "step",
        2,
        result={
            "command_id": command["id"],
            "success": True,
            "observations": observations(POSE),
        },
    )
    assert call(client, headers, report)["command"] is not None


def test_inspection_state_reaches_terrain_and_survives_unverified_reports(client, session):
    headers = device(session)
    command = ready(client, headers)["command"]
    door = {"x": 0, "y": 63, "z": 1, "name": "minecraft:oak_door"}
    scan = {"run": "run-1", "center": {"x": 0, "y": 63, "z": 0}, "radius": 2, "observations": [door]}
    assert client.post("/api/v1/device/exploration/scan", headers=headers, json=scan).status_code == 200
    chunk = {"x": 0, "y": 3, "z": 0}

    def fetch(revision=None):
        response = client.post(
            "/api/v1/blocks/chunks", json={"chunks": [{**chunk, "revision": revision}]}
        )
        assert response.status_code == 200, response.text
        return response.json()["chunks"]

    unknown = fetch()[0]
    assert unknown["blocks"] == [{**door, "direction": None}]
    observed = {"open": False, "hinge": "right", "half": "lower", "facing": "south"}
    call(client, headers, payload("step", 2, result={
        "command_id": command["id"], "success": True, "observations": [door | {"state": observed}],
    }))
    verified = fetch(unknown["revision"])[0]
    assert verified["blocks"] == [{**door, "direction": "south", "state": observed}]

    turtle = session.get(Computer, 81)
    assert store_observations(session, turtle, [BlockCreate(**door)]) == []
    session.commit()
    assert fetch(verified["revision"]) == []
    opened = observed | {"open": True}
    assert store_observations(session, turtle, [BlockCreate(**door, state=opened)])
    session.commit()
    changed = fetch(verified["revision"])[0]
    assert changed["blocks"][0]["state"] == opened
    assert store_observations(session, turtle, [BlockCreate(**(door | {"name": "minecraft:stone"}))])
    session.commit()
    assert fetch(changed["revision"])[0]["blocks"] == [
        {**door, "name": "minecraft:stone", "direction": None}
    ]


def test_rpc_reports_root_fuel_without_changing_pose_fencing(client, session):
    headers = device(session)
    call(client, headers, payload(pose={**POSE, "fuel": 99}, fuel=1000))
    session.expire_all()
    assert session.get(Computer, 81).fuel == 1000
    imported = call(client, headers, payload("import", 1, final=True, fuel="unlimited"))
    assert imported["command"]["kind"] == "survey"
    session.expire_all()
    assert session.get(Computer, 81).fuel == "unlimited"


def test_geo_sweep_routes_through_unvisited_air_without_local_surveys(client, session):
    headers = device(session)
    command = ready(client, headers)["command"]
    assert command["kind"] == "survey" and command["geo_route"]
    radius, side = 3, 7
    mask = bytearray((side**3 + 7) // 8)
    for index in range(side**3):
        x, y, z = index // side**2, index // side % side, index % side
        if x < radius or y != radius or z != radius:
            mask[index // 8] |= 1 << (index % 8)
    result = {
        "command_id": command["id"],
        "success": True,
        "geo": {"radius": radius, "occupied": mask.hex()},
    }
    moved = call(client, headers, payload("step", 2, result=result))
    assert moved["command"]["target"] == {"x": 1, "y": 63, "z": 0}
    assert moved["command"]["frontier"] == {"x": 3, "y": 63, "z": 0}
    cell = {**moved["command"]["target"], "direction": "east"}
    report = payload("step", 3, pose=cell, result={"command_id": 2, "success": True})
    forward = call(client, headers, report)
    assert forward["command"]["kind"] == "move"
    assert forward["command"]["target"] == {"x": 2, "y": 63, "z": 0}
    assert forward["command"]["frontier"] == moved["command"]["frontier"]
    assert session.exec(select(ExplorationScan)).one().occupied == mask
    call(client, headers, payload(run="different-coordinate-frame", pose=cell))
    assert session.exec(select(ExplorationScan)).all() == []


def test_authenticated_idempotent_steps_and_pause_resume(client, session, monkeypatch):
    clock = [0.0]
    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: clock[0])
    headers = device(session)
    ready(client, headers)
    report = payload(
        "step",
        2,
        result={"command_id": 1, "success": True, "observations": observations(POSE)},
    )
    command = call(client, headers, report)
    assert command["command"]["kind"] == "move"
    assert (
        sum(
            abs(command["command"]["target"][axis] - POSE[axis])
            for axis in ("x", "y", "z")
        )
        == 1
    )
    assert call(client, headers, report) == command, (
        "retry must not issue a second instruction"
    )
    target = {**command["command"]["target"], "direction": "east"}
    clock[0] += 2  # Native movement/survey time replenishes observation tokens.
    advanced = call(
        client,
        headers,
        payload(
            "step",
            3,
            pose=target,
            result={
                "command_id": 2,
                "success": True,
                "observations": observations(target),
            },
        ),
    )
    assert advanced["steps"] == 1
    stopped = call(
        client,
        headers,
        payload(
            "pause",
            4,
            pose=target,
            result={
                "command_id": 2,
                "success": True,
                "observations": observations(target),
            },
        ),
    )
    assert stopped["status"] == "paused" and stopped["command"] is None
    assert stopped["steps"] == 1, (
        "lost-response cancellation must not acknowledge an old step twice"
    )
    resumed = call(client, headers, payload(run="run-2", pose=target))
    assert resumed["command"]["kind"] == "survey" and resumed["steps"] == 1
    assert (
        client.post(
            "/api/v1/device/exploration", headers=headers, json=payload("step", 5)
        ).status_code
        == 409
    )
    job = session.get(ExplorationJob, 81)
    session.refresh(job)
    assert job.run == "run-2" and job.steps == 1
    assert client.get("/api/v1/exploration/81").json()["home"] == {
        "x": 0,
        "y": 63,
        "z": 0,
    }


def test_disconnected_pose_can_resume_with_explicit_new_home(
    client, session, monkeypatch
):
    clock = [0.0]
    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: clock[0])
    headers = device(session)
    ready(client, headers)
    corrected = {**POSE, "x": 100}
    job = session.get(ExplorationJob, 81)
    job.return_mode = True
    job.steps = 8
    session.add(job)
    session.commit()

    started = call(client, headers, payload(run="after-gps", pose=corrected))
    assert started["command"]["kind"] == "survey"
    report = payload(
        "step",
        1,
        run="after-gps",
        pose=corrected,
        result={
            "command_id": 0,
            "success": True,
            "observations": observations(corrected),
        },
    )
    stopped = call(client, headers, report)
    assert stopped["status"] == "paused"
    assert stopped["command"] is None
    assert "home (0, 63, 0)" in stopped["reason"]
    assert (
        client.post(
            "/api/v1/device/exploration",
            headers=headers,
            json=report | {"set_home": True},
        ).status_code
        == 422
    )

    start = payload(run="new-home", pose=corrected, set_home=True)
    restarted = call(client, headers, start)
    assert restarted["command"]["kind"] == "survey"
    assert restarted["steps"] == 8 and restarted["visits"] == stopped["visits"]
    assert call(client, headers, start) == restarted
    assert client.get("/api/v1/exploration/81").json()["home"] == {
        "x": 100,
        "y": 63,
        "z": 0,
    }
    assert session.get(ExplorationVisit, (81, 0, 63, 0)) is not None
    assert (
        client.post(
            "/api/v1/device/exploration", headers=headers, json=report
        ).status_code
        == 409
    )
    clock[0] += 2
    next_step = call(client, headers, report | {"run": "new-home"})
    assert next_step["status"] == "running"
    assert next_step["command"]["kind"] == "move"


def test_device_bearer_required_and_revocation_enforced(client, session):
    assert client.post("/api/v1/device/exploration", json=payload()).status_code == 401
    headers = device(session)
    ready(client, headers)
    credential = session.get(DeviceCredential, 81)
    credential.revoked = True
    session.add(credential)
    session.commit()
    assert (
        client.post(
            "/api/v1/device/exploration", headers=headers, json=payload("pause", 2)
        ).status_code
        == 401
    )


def test_invalid_ack_pose_and_arbitrary_code_are_rejected(client, session):
    headers = device(session)
    ready(client, headers)
    bad = payload("step", 2, result={"command_id": 999, "success": True})
    assert (
        client.post("/api/v1/device/exploration", headers=headers, json=bad).status_code
        == 409
    )
    bad["result"]["command_id"] = 1
    bad["pose"] = {**POSE, "x": 100}
    assert (
        client.post("/api/v1/device/exploration", headers=headers, json=bad).status_code
        == 409
    )
    assert (
        client.post(
            "/api/v1/device/exploration",
            headers=headers,
            json=payload(code="turtle.dig()"),
        ).status_code
        == 422
    )


def test_visit_quota_is_explicit_and_recoverable(client, session, monkeypatch):
    headers = device(session)
    monkeypatch.setattr(get_settings(), "exploration_visits_per_device", 1)
    call(client, headers, payload())
    paused = call(
        client,
        headers,
        payload("import", 1, visits=[{"x": 1, "y": 63, "z": 0}], final=True),
    )
    assert paused["status"] == "paused" and "quota" in paused["reason"]
    assert paused["command"] is None
    monkeypatch.setattr(get_settings(), "exploration_visits_per_device", 10000)
    resumed = call(client, headers, payload(run="run-2"))
    assert resumed["needs_import"]
    result = call(client, headers, payload("import", 1, run="run-2", final=True))
    assert result["command"]["kind"] == "survey"


def test_progress_beyond_former_turtle_cell_limit_is_persistent(client, session):
    headers = device(session)
    ready(client, headers)
    job = session.get(ExplorationJob, 81)
    job.visits = 4097
    session.add(job)
    session.add_all(
        [
            ExplorationVisit(
                computer_id=81,
                org_id=1,
                owner_id=1,
                world_id=1,
                dimension="minecraft:overworld",
                x=x,
                y=63,
                z=0,
                scanned=True,
            )
            for x in range(1, 4097)
        ]
    )
    session.commit()
    resumed = call(client, headers, payload(run="after-cap"))
    assert resumed["visits"] == 4097 and resumed["status"] == "running"
    assert resumed["command"]["kind"] == "survey"


def test_planning_budget_pauses_without_losing_acknowledged_observations(
    client, session, monkeypatch
):
    headers = device(session)
    ready(client, headers)
    monkeypatch.setattr(get_settings(), "exploration_search_seconds", 1e-12)
    response = call(
        client,
        headers,
        payload(
            "step",
            2,
            result={
                "command_id": 1,
                "success": True,
                "observations": observations(POSE),
            },
        ),
    )
    assert response["status"] == "paused" and "planning" in response["reason"].lower()
    assert session.get(ExplorationVisit, (81, 0, 63, 0)).scanned


def test_server_routes_home_before_fuel_reserve(client, session, monkeypatch):
    clock = [0.0]
    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: clock[0])
    headers = device(session)
    ready(client, headers)
    for x in (1, 2):
        session.add(
            ExplorationVisit(
                computer_id=81,
                org_id=1,
                owner_id=1,
                world_id=1,
                dimension="minecraft:overworld",
                x=x,
                y=63,
                z=0,
                scanned=True,
            )
        )
    session.commit()
    current = {**POSE, "x": 2}
    started = call(client, headers, payload(run="fuel-run", pose=current, fuel=22))
    assert started["command"]["kind"] == "survey"
    response = call(
        client,
        headers,
        payload(
            "step",
            1,
            run="fuel-run",
            pose=current,
            fuel=22,
            result={
                "command_id": 0,
                "success": True,
                "observations": observations(current),
            },
        ),
    )
    assert response["status"] == "returning"
    assert response["command"]["target"] == {"x": 1, "y": 63, "z": 0}

    current["x"] = 1
    clock[0] += 3
    response = call(
        client,
        headers,
        payload(
            "step",
            2,
            run="fuel-run",
            pose=current,
            fuel=0,
            result={"command_id": 1, "success": True, "observations": observations(current)},
        ),
    )
    assert response["status"] == "paused" and response["command"] is None
    assert "have 0 fuel, need 1 for the known route" in response["reason"]


def test_stop_at_home_logs_reported_fuel_and_exact_minimum(client, session, monkeypatch):
    clock = [0.0]
    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: clock[0])
    headers = device(session)
    ready(client, headers)
    reserve = get_settings().exploration_fuel_reserve
    minimum = reserve + 3

    def survey(run, fuel):
        started = call(client, headers, payload(run=run, fuel=fuel))
        assert started["command"]["kind"] == "survey"
        return call(
            client,
            headers,
            payload(
                "step",
                1,
                run=run,
                fuel=fuel,
                result={"command_id": 0, "success": True, "observations": observations(POSE)},
            ),
        )

    stopped = survey("low-fuel", minimum - 1)
    assert stopped["status"] == "completed" and stopped["command"] is None
    assert f"have {minimum - 1}, need at least {minimum}" in stopped["reason"]
    assert f"{reserve} kept in reserve" in stopped["reason"]
    entry = session.exec(
        select(TurtleLog).where(TurtleLog.message == "Exploration: " + stopped["reason"])
    ).one()
    assert entry.computer_id == 81

    clock[0] += 3
    resumed = survey("refueled", minimum)
    assert resumed["command"]["kind"] == "move"


@pytest.mark.parametrize("limit", ["blocks_per_user", "blocks_per_org"])
def test_terrain_quota_pauses_explicitly_and_resumes_after_policy_change(
    client, session, monkeypatch, limit
):
    from app.core.security import policy

    clock = [0.0]
    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: clock[0])
    headers = device(session)
    ready(client, headers)
    config = policy(session)
    setattr(config, limit, 1)
    session.add(config)
    session.commit()
    result = {"command_id": 1, "success": True, "observations": observations(POSE)}
    response = call(client, headers, payload("step", 2, result=result))
    assert (
        response["status"] == "paused" and "Terrain storage quota" in response["reason"]
    )
    assert response["command"] is None
    setattr(config, limit, 0)
    session.add(config)
    session.commit()
    clock[0] += 2
    resumed = call(client, headers, payload(run="quota-resume"))
    assert not resumed["needs_import"] and resumed["command"]["kind"] == "survey"
    result["command_id"] = 0
    next_step = call(
        client, headers, payload("step", 1, run="quota-resume", result=result)
    )
    assert next_step["status"] == "running" and next_step["command"]["kind"] == "move"


def test_server_explores_tree_and_cave_then_returns_home(client, session, monkeypatch):
    clock = [0.0]
    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: clock[0])
    headers = device(session)
    response = ready(client, headers)
    current, fuel = dict(POSE), 1000

    def block(x, y, z):
        if abs(x) > 3 or abs(z) > 3 or y < 60 or y > 65:
            return "minecraft:stone"
        if y <= 62:
            if x == 2 and z == 0:
                return None
            if y < 62 and x in (1, 2) and z in (0, 1):
                return None
            return "minecraft:stone"
        if x == 1 and z == 1 and y < 65:
            return "minecraft:oak_log"
        if y == 65 and x in (0, 1, 2) and z in (0, 1, 2):
            return "minecraft:oak_leaves"
        return None

    for _ in range(600):
        command = response["command"]
        if command is None:
            break
        assert command["expected"] == current
        if command["kind"] == "move":
            target = command["target"]
            assert block(**target) is None, "planner must not move into trees/solids"
            direction = current["direction"]
            if target["x"] != current["x"]:
                direction = "east" if target["x"] > current["x"] else "west"
            elif target["z"] != current["z"]:
                direction = "south" if target["z"] > current["z"] else "north"
            current = {**target, "direction": direction}
            fuel -= 1
        rows = []
        for dx, dy, dz in (
            (1, 0, 0),
            (-1, 0, 0),
            (0, 1, 0),
            (0, -1, 0),
            (0, 0, 1),
            (0, 0, -1),
        ):
            cell = {
                "x": current["x"] + dx,
                "y": current["y"] + dy,
                "z": current["z"] + dz,
            }
            rows.append({**cell, "name": block(**cell) or "minecraft:air"})
        clock[0] += 3
        response = call(
            client,
            headers,
            payload(
                "step",
                response["sequence"] + 1,
                pose=current,
                fuel=fuel,
                result={
                    "command_id": command["id"],
                    "success": True,
                    "observations": rows,
                },
            ),
        )
    assert response["status"] == "completed", response
    assert "refuel" not in response["reason"].lower(), response
    assert {axis: current[axis] for axis in ("x", "y", "z")} == {
        "x": 0,
        "y": 63,
        "z": 0,
    }
    assert session.get(ExplorationVisit, (81, 1, 63, 0)).scanned
    assert session.get(ExplorationVisit, (81, 1, 60, 1)).scanned
