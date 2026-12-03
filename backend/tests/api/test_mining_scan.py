from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from sqlmodel import select

from app.core.config import get_settings
from app.models.auth import Organisation, User, World
from app.models.blocks import Block
from app.models.exploration import ExplorationJob, ExplorationScan
from tests.auth_helpers import device_connect
from tests.conftest import TEST_HASH, TEST_PASSWORD

SCAN = "/api/v1/mining/search/scan?world_id=1&dimension=minecraft:overworld"
SEARCH = SCAN.replace("/scan?", "?")
SCOUT_ID = 77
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


def register(socket, **extra):
    socket.send_json(
        {
            "message": "register",
            "data": {
                **POSE,
                "stationary_scan": 1,
                "program_status": "idle",
                "manual_control": 1,
                **extra,
            },
        }
    )
    assert socket.receive_json()["message"] == "registered"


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
        joined = executor.submit(client.post, SCAN, json=DATA, headers=headers)
        response = client.post(SCAN, json=DATA)
        assert response.status_code == 409 and "pending" in error(response)
        manual = client.post(
            f"/api/v1/computers/{SCOUT_ID}/manual", json={"action": "begin"}
        )
        assert manual.status_code == 409 and "Geo Scanner" in error(manual)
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
