import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from itertools import product
from uuid import uuid4

import pytest
from sqlmodel import select

from app.core.config import get_settings
from app.models.auth import Organisation, User, World
from app.models.blocks import Block
from app.models.exploration import ExplorationJob, ExplorationScan
from app.schemas.mining_region import MAX_MINING_RUNS
from tests.auth_helpers import device_connect
from tests.conftest import TEST_HASH, TEST_PASSWORD

SCAN = "/api/v1/mining/search/scan?world_id=1&dimension=minecraft:overworld"
SEARCH = SCAN.replace("/scan?", "?")
SCOUT_ID = 77
MANUAL_SCAN = f"/api/v1/computers/{SCOUT_ID}/geo-scan?world_id=1&dimension=minecraft:overworld"
MANUAL_UPLOAD = "/api/v1/device/exploration/manual-scan"
POSE = {"x": -7, "y": 63, "z": 0, "direction": "north"}
CENTER = {"x": -7, "y": 63, "z": 0}
IRON = "minecraft:iron_ore"
STONE = "minecraft:stone"
AIR = "minecraft:air"
DATA = {
    "computer_id": SCOUT_ID,
    "selection": {
        "chunks": [{"x": -1, "z": 0}],
        "min_y": 61,
        "max_y": 65,
        "ore_types": [IRON],
    },
}


def register(socket, *, pose=POSE, **extra):
    socket.send_json(
        {
            "message": "register",
            "data": {
                **pose,
                "stationary_scan": 1,
                "program_status": "idle",
                "manual_control": 1,
                **extra,
            },
        }
    )
    frame = socket.receive_json()
    assert frame["message"] == "registered", frame


def start(client, executor, socket, **options):
    future = executor.submit(client.post, SCAN, json=DATA, **options)
    frame = socket.receive_json()
    assert frame["message"] == "stationary_scan"
    command = frame["data"]
    assert command["expected"] == POSE
    assert command["selection"] == DATA["selection"]
    return future, command


def ack(socket, command, status="ok", **result):
    if status == "ok":
        result = {"pose": POSE, "radius": 4, **result}
    socket.send_json(
        {
            "message": "stationary_scan_result",
            "data": {"request_id": command["request_id"], "status": status, **result},
        }
    )


def error(response):
    return response.json()["error"]["message"]


def observation(cell, name=STONE, **scope):
    return Block(
        x=cell[0],
        y=cell[1],
        z=cell[2],
        name=name,
        **(dict(org_id=1, owner_id=1, world_id=1) | scope),
    )


def scan_ore(cell):
    return {"x": cell[0], "y": cell[1], "z": cell[2], "name": IRON}


def run(y, z, min_x, max_x):
    return {"y": y, "z": z, "min_x": min_x, "max_x": max_x}


def exact_scan(*runs, ore_types=(IRON,)):
    return {
        "computer_id": SCOUT_ID,
        "selection": {"runs": runs, "ore_types": ore_types},
    }


def search_cells(client):
    response = client.post(SEARCH, json=DATA["selection"])
    assert response.status_code == 200, response.text
    return {
        (block["x"], block["y"], block["z"])
        for vein in response.json()["veins"]
        for block in vein["blocks"]
    }


def test_scan_refreshes_known_stone_without_writing_another_owners_observation(
    client, session
):
    owner_cell, shadowed_cell, peer_cell = (-7, 62, 0), (-8, 63, 0), (-6, 63, 0)
    owned = observation(owner_cell)
    hidden = observation(shadowed_cell)
    elsewhere = observation(owner_cell, dimension="minecraft:the_nether")
    session.add(User(id=2, org_id=1, username="neighbour"))
    session.add_all([owned, hidden, elsewhere])
    session.commit()
    peer_rows = [observation(cell, owner_id=2) for cell in (shadowed_cell, peer_cell)]
    session.add_all(peer_rows)
    session.commit()
    assert search_cells(client) == set()

    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        future, command = start(client, executor, socket)
        assert command["max_rows"] == 4
        ack(
            socket,
            command,
            observations=[
                scan_ore(cell) for cell in (owner_cell, shadowed_cell, peer_cell)
            ],
        )
        response = future.result(timeout=5)
        assert response.status_code == 200, response.text
        assert response.json() == {
            "source": "geo_scanner",
            "surveyed_cells": 3,
            "observed_ore": 3,
            "radius": 4,
            "center": CENTER,
        }
        assert search_cells(client) == {owner_cell, shadowed_cell, peer_cell}
        for row, name in [
            (owned, IRON),
            (elsewhere, STONE),
            *((peer, STONE) for peer in peer_rows),
        ]:
            session.refresh(row)
            assert row.name == name
        assert session.exec(select(ExplorationScan)).all() == []


@pytest.mark.parametrize("concurrent", ["insert", "update", "revert"])
def test_scan_preserves_sections_changed_during_dispatch(client, session, concurrent):
    accepted_cell, conflict_cell = (-7, 62, 0), (-6, 64, 0)
    session.add(User(id=2, org_id=1, username="neighbour"))
    newer = observation(conflict_cell, owner_id=2)
    if concurrent != "insert":
        session.add(newer)
    session.commit()
    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        future, command = start(client, executor, socket)
        # Updating a shared owner in place keeps the row ID. Even changes that
        # restore the original value must fence out the earlier scanner sample.
        newer.name = AIR
        session.add(newer)
        session.commit()
        if concurrent == "revert":
            newer.name = STONE
            session.commit()
        ack(
            socket,
            command,
            observations=[scan_ore(accepted_cell), scan_ore(conflict_cell)],
        )
        response = future.result(timeout=5)
        assert response.status_code == 200, response.text
        assert response.json()["surveyed_cells"] == response.json()["observed_ore"] == 1
        assert search_cells(client) == {accepted_cell}
        session.refresh(newer)
        assert newer.name == (STONE if concurrent == "revert" else AIR)


def test_busy_and_idempotent_requests_do_not_dispatch_a_second_scan(client):
    headers = {"Idempotency-Key": uuid4().hex}
    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        future, command = start(client, executor, socket, headers=headers)
        response = client.post(SCAN, json=DATA)
        assert response.status_code == 409 and "pending" in error(response)
        manual = client.post(
            f"/api/v1/computers/{SCOUT_ID}/manual", json={"action": "begin"}
        )
        assert manual.status_code == 409 and "Geo Scanner" in error(manual)
        joined = executor.submit(client.post, SCAN, json=DATA, headers=headers)
        ack(socket, command)
        first = future.result(timeout=5)
        assert first.status_code == 200, first.text
        assert joined.result(timeout=5).json() == first.json()
        assert client.post(SCAN, json=DATA, headers=headers).json() == first.json()
        assert first.json()["surveyed_cells"] == first.json()["observed_ore"] == 0


def test_same_pose_explicit_scan_after_reported_cooldown(client):
    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        first, command = start(client, executor, socket)
        ack(socket, command, "cooldown", cooldown_ms=2750)
        response = first.result(timeout=5)
        assert response.status_code == 429 and "cooling down" in error(response)
        assert response.headers["Retry-After"] == "3"
        # The live device owns hardware cooldown. A new click after cooldown is
        # a new request, even if the scout has not moved.
        second, again = start(client, executor, socket)
        assert again["request_id"] != command["request_id"]
        ack(socket, again)
        assert second.result(timeout=5).status_code == 200


@pytest.mark.parametrize(
    ("status", "message"),
    [("missing", "Equip a supported Geo Scanner"), ("fuel", "fuel reserve")],
)
def test_reports_missing_scanner_and_return_fuel(client, session, status, message):
    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket, fuel=24)
        fields = {
            "org_id": 1,
            "owner_id": 1,
            "world_id": 1,
            "dimension": "minecraft:overworld",
        }
        session.add(
            ExplorationJob(
                computer_id=SCOUT_ID, home_x=-7, home_y=63, home_z=1, **fields
            )
        )
        session.add(Block(x=-7, y=63, z=1, name=AIR, **fields))
        session.commit()
        future, command = start(client, executor, socket)
        assert command["fuel_reserve"] == get_settings().exploration_fuel_reserve + 3
        ack(socket, command, status)
        response = future.result(timeout=5)
        assert response.status_code == 409 and message in error(response)


def test_busy_or_unupdated_turtle_is_rejected_before_dispatch(client):
    with device_connect(client, SCOUT_ID) as socket:
        register(socket, program_status="exploring")
        busy = client.post(SCAN, json=DATA)
        assert busy.status_code == 409 and "busy" in error(busy)
        register(socket, stationary_scan=None)
        old = client.post(SCAN, json=DATA)
        assert old.status_code == 409 and "Update" in error(old)
        register(socket)
        old = client.post(MANUAL_SCAN)
        assert old.status_code == 409 and "Update" in error(old)


def test_manual_scan_maps_the_full_radius_without_an_exploration_job(client, session):
    secret = uuid4().hex
    headers = {"Authorization": f"Bearer {secret}"}
    known_cell = (POSE["x"] + 1, POSE["y"], POSE["z"])
    edge_cell = (POSE["x"] + 16, POSE["y"], POSE["z"] - 16)
    session.add(observation(known_cell))
    session.commit()

    with ExitStack() as connections, ThreadPoolExecutor() as executor:
        browser = connections.enter_context(client.websocket_connect("/client/ws"))
        assert browser.receive_json()["message"] == "snapshot"
        socket = connections.enter_context(device_connect(client, SCOUT_ID, secret=secret))
        register(socket, stationary_scan_full=1, geo_scanner_equipped=True)
        device = browser.receive_json()["data"]
        assert device["geo_scan_control"] is True
        assert device["geo_scanner_equipped"] is True

        future = executor.submit(client.post, MANUAL_SCAN)
        frame = socket.receive_json()
        assert frame["message"] == "stationary_scan"
        command = frame["data"]
        assert command["expected"] == POSE
        assert command["full"] is True and "selection" not in command
        assert command["fuel_reserve"] == get_settings().exploration_fuel_reserve + 2
        batch = {
            "run": command["request_id"],
            "center": CENTER,
            "radius": 16,
            "observations": [scan_ore(known_cell), scan_ore(edge_cell)],
        }
        assert client.post(MANUAL_UPLOAD, json=batch).status_code == 401
        assert client.post(MANUAL_UPLOAD, headers=headers, json=batch).status_code == 503
        pending = client.post(MANUAL_SCAN)
        assert pending.status_code == 409 and "pending" in error(pending)

        ack(socket, command, radius=16)
        response = future.result(timeout=5)
        assert response.status_code == 200 and response.json() == {"radius": 16, "center": CENTER}
        invalid = batch | {"observations": [scan_ore((edge_cell[0] + 1, *edge_cell[1:]))]}
        assert client.post(MANUAL_UPLOAD, headers=headers, json=invalid).status_code == 422
        uploaded = client.post(MANUAL_UPLOAD, headers=headers, json=batch)
        assert uploaded.status_code == 200 and uploaded.json() == {"accepted": 2}
        event = browser.receive_json()
        assert event["message"] == "block"
        assert event["data"]["name"] == IRON
        assert (event["data"]["x"], event["data"]["y"], event["data"]["z"]) == edge_cell
        assert session.exec(select(ExplorationJob)).all() == []
        assert {row.name for row in session.exec(select(Block)).all()} == {STONE, IRON}

    assert client.post(MANUAL_UPLOAD, headers=headers, json=batch).status_code == 409


def test_full_scan_runs_between_actions_in_the_same_manual_session(client):
    manual_url = MANUAL_SCAN.replace("/geo-scan?", "/manual?")

    def manual_ack(socket, command, status, pose=POSE):
        socket.send_json(
            {
                "message": "manual_result",
                "data": {
                    "request_id": command["request_id"],
                    "status": status,
                    "position": pose,
                },
            }
        )

    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket, stationary_scan_full=1, stationary_scan_manual_control=1)
        begun = executor.submit(client.post, manual_url, json={"action": "begin"})
        command = socket.receive_json()["data"]
        assert command["action"] == "begin"
        manual_ack(socket, command, "ready")
        session = {"session_id": begun.result(timeout=5).json()["session_id"]}
        socket.send_json(
            {"message": "position", "data": {**POSE, "program_status": "manual"}}
        )

        assert client.post(MANUAL_SCAN).status_code == 409
        wrong_session = client.post(MANUAL_SCAN, json={"session_id": "0" * 32})
        assert wrong_session.status_code == 409 and "session expired" in error(wrong_session)

        move = executor.submit(client.post, manual_url, json={"action": "forward", **session})
        command = socket.receive_json()["data"]
        assert command["action"] == "forward"
        conflict = client.post(MANUAL_SCAN, json=session)
        assert conflict.status_code == 409 and "acknowledgement" in error(conflict)
        moved_pose = POSE | {"z": -1}
        manual_ack(socket, command, "ok", moved_pose)
        assert move.result(timeout=5).status_code == 200

        scan = executor.submit(client.post, MANUAL_SCAN, json=session)
        frame = socket.receive_json()
        assert frame["message"] == "stationary_scan"
        command = frame["data"]
        assert command["full"] is True and command["expected"] == moved_pose
        assert command["session_id"] == session["session_id"]
        assert command["lease_expires_at_ms"] > command["expires_at_ms"]
        for action in ("forward", "ping", "end"):
            conflict = client.post(manual_url, json={"action": action, **session})
            assert conflict.status_code == 409 and "Geo Scanner" in error(conflict)
        ack(socket, command, pose=moved_pose)
        response = scan.result(timeout=5)
        assert response.status_code == 200
        assert response.json() == {"radius": 4, "center": CENTER | {"z": -1}}

        move = executor.submit(client.post, manual_url, json={"action": "back", **session})
        command = socket.receive_json()["data"]
        assert command["action"] == "back"
        manual_ack(socket, command, "ok")
        assert move.result(timeout=5).status_code == 200


def test_legacy_controller_keeps_map_search_and_legacy_scan(client):
    data = exact_scan(run(63, 0, -6, -6))
    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        response = client.post(SCAN, json=data)
        assert response.status_code == 409
        assert "Update the turtle controller" in error(response)
        survey = client.post(SEARCH, json=data["selection"])
        assert survey.status_code == 200 and survey.json()["volume"] == 1
        future, command = start(client, executor, socket)
        ack(socket, command)
        assert future.result(timeout=5).status_code == 200


def test_exact_scan_command_fits_websocket_limit_at_world_bounds(client):
    pose = POSE | {"x": -29_999_984, "y": -48, "z": 29_999_984}
    ys = range(pose["y"] - 16, pose["y"] + 17)
    zs = range(pose["z"] - 16, pose["z"] + 17)
    xs = range(pose["x"] - 16, pose["x"] + 17)
    # Alternating singleton runs maximize the number of runs per line. Exercise
    # the browser's full run budget, both corner bits, and the full ore type budget.
    runs = [run(y, z, x, x) for y, z, x in product(ys, zs, xs[::2])]
    runs = runs[: MAX_MINING_RUNS - 1] + runs[-1:]
    assert len(runs) == MAX_MINING_RUNS
    types = ["test:" + "x" * 92 + f"{number:03d}" for number in range(256)]
    selected = {(row["min_x"], row["y"], row["z"]) for row in runs}
    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket, pose=pose, stationary_scan_runs=1)
        future = executor.submit(
            client.post, SCAN, json=exact_scan(*runs, ore_types=types)
        )
        frame = socket.receive_text()
        assert len(frame.encode("utf-8")) < 128 * 1024
        message = json.loads(frame)
        assert message["message"] == "stationary_scan"
        command = message["data"]
        assert command["expected"] == pose
        assert command["min_radius"] == 1
        assert command["fuel_reserve"] == get_settings().exploration_fuel_reserve + 2
        selection = command["selection"]
        assert set(selection) == {"mask", "ore_types"}
        assert selection["ore_types"] == types
        assert len(selection["mask"]) == 8986
        mask = bytes.fromhex(selection["mask"])
        decoded = {
            (x, y, z)
            for index, (y, z, x) in enumerate(product(ys, zs, xs))
            if mask[index // 8] & (1 << (index % 8))
        }
        assert decoded == selected
        assert mask[0] & 1 and mask[-1] == 1
        ack(
            socket,
            command,
            pose=pose,
            radius=16,
            observations=[
                scan_ore((xs[0], ys[0], zs[0])),
                scan_ore((xs[-1], ys[-1], zs[-1])),
            ],
        )
        response = future.result(timeout=5)
        assert response.status_code == 200, response.text
        assert response.json()["surveyed_cells"] == 2


def test_exact_scan_clips_runs_and_fences_only_intersecting_sections(
    client, session, monkeypatch
):
    from app.services import mining_scan

    captured = []
    real_versions = mining_scan.chunk_versions

    def versions(session, scope, keys):
        captured.append(set(keys))
        return real_versions(session, scope, keys)

    monkeypatch.setattr(mining_scan, "chunk_versions", versions)
    accepted_cell, conflict_cell = (-7, 62, 0), (-6, 64, 0)
    data = exact_scan(run(62, 0, -50, -22), run(62, 0, -7, -7), run(64, 0, -6, -6))
    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket, stationary_scan_runs=1)
        future = executor.submit(client.post, SCAN, json=data)
        command = socket.receive_json()["data"]
        assert captured == [{(-2, 3, 0), (-1, 3, 0), (-1, 4, 0)}]
        mask = bytes.fromhex(command["selection"]["mask"])
        # At this Y/Z the clipped run occupies exactly the first two X bits.
        index = (15 * 33 + 16) * 33
        line = (int.from_bytes(mask, "little") >> index) & ((1 << 33) - 1)
        assert line == (1 << 16) | 3
        # This cell is unselected but shares the conflict cell's section.
        session.add(observation((-5, 64, 0)))
        session.commit()
        ack(
            socket,
            command,
            observations=[scan_ore(accepted_cell), scan_ore(conflict_cell)],
        )
        response = future.result(timeout=5)
        assert response.status_code == 200, response.text
        assert response.json()["surveyed_cells"] == response.json()["observed_ore"] == 1
        assert search_cells(client) == {accepted_cell}


@pytest.mark.parametrize(("cell", "radius"), [((-8, 63, 0), 4), ((-10, 63, 0), 2)])
def test_exact_scan_rejects_gap_or_out_of_radius_reply(client, session, cell, radius):
    data = exact_scan(run(63, 0, -10, -10), run(63, 0, -6, -6))
    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket, stationary_scan_runs=1)
        future = executor.submit(client.post, SCAN, json=data)
        command = socket.receive_json()["data"]
        ack(socket, command, radius=radius, observations=[scan_ore(cell)])
        assert future.result(timeout=5).status_code == 502
        assert session.exec(select(Block)).all() == []


def test_exact_scan_computes_chebyshev_radius_and_rejects_mixed_variants(client):
    data = exact_scan(run(65, -2, -25, -23), run(69, 2, -15, -11))
    mixed = data | {"selection": DATA["selection"] | data["selection"]}
    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket, stationary_scan_runs=1)
        assert client.post(SCAN, json=mixed).status_code == 422
        far = exact_scan(run(63, 0, -25, -24))
        rejected = client.post(SCAN, json=far)
        assert rejected.status_code == 409
        assert "beyond Geo Scanner range" in error(rejected)
        future = executor.submit(client.post, SCAN, json=data)
        command = socket.receive_json()["data"]
        assert command["min_radius"] == 6
        ack(socket, command, radius=5)
        assert future.result(timeout=5).status_code == 502


def test_result_requires_unchanged_pose_and_exact_scoped_coordinates(client, session):
    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        future, command = start(client, executor, socket)
        for pose in (POSE | {"direction": "east"}, POSE):
            socket.send_json({"message": "position", "data": pose})
        ack(socket, command)
        stale = future.result(timeout=5)
        assert stale.status_code == 409 and "pose changed" in error(stale)
        future, command = start(client, executor, socket)
        # This cell is within the scanner radius but outside the selected chunk.
        ack(
            socket,
            command,
            radius=8,
            observations=[{"x": 0, "y": 63, "z": 0, "name": IRON}],
        )
        invalid = future.result(timeout=5)
        assert invalid.status_code == 502
        assert session.exec(select(Block)).all() == []


def test_expired_request_ignores_late_or_duplicate_results(
    client, session, monkeypatch
):
    monkeypatch.setattr("app.websockets.stationary_scan.SCAN_ACK_SECONDS", 0.5)
    with device_connect(client, SCOUT_ID) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        first, expired = start(client, executor, socket)
        assert first.result(timeout=5).status_code == 504
        second, current = start(client, executor, socket)
        for command in (expired, expired):
            ack(
                socket, command, observations=[{"x": -6, "y": 63, "z": 0, "name": IRON}]
            )
        ack(socket, current)
        assert second.result(timeout=5).json()["observed_ore"] == 0
        assert session.exec(select(Block)).all() == []


def test_scan_enforces_owner_admin_and_exact_world(client, session):
    org = session.get(Organisation, 1)
    org.share_control = org.share_turtles = True
    session.add(User(id=2, org_id=1, username="member", password_hash=TEST_HASH))
    session.add(World(id=2, org_id=1, name="Elsewhere"))
    session.commit()
    with device_connect(client, SCOUT_ID) as socket:
        register(socket)
        assert (
            client.post(SCAN.replace("world_id=1", "world_id=2"), json=DATA).status_code
            == 404
        )
        signed_in = client.post(
            "/api/v1/auth/login", json={"username": "member", "password": TEST_PASSWORD}
        )
        assert signed_in.status_code == 200
        client.headers["X-CSRF-Token"] = client.cookies["cc_csrf"]
        forbidden = client.post(SCAN, json=DATA)
        assert forbidden.status_code == 403 and "owner" in error(forbidden)
        forbidden = client.post(MANUAL_SCAN)
        assert forbidden.status_code == 403 and "owner" in error(forbidden)
