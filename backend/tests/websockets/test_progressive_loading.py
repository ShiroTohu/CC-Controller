"""Devices and skin HTTP requests must not wait behind terrain preparation."""

from threading import Event

import pytest
from starlette.websockets import WebSocketDisconnect

from app.websockets import client as client_socket
from app.models.auth import User
from tests.auth_helpers import Block, Computer, device_connect
from tests.conftest import TEST_HASH, TEST_PASSWORD
from tests.websockets.test_client_messages import register


def hold_terrain(monkeypatch):
    entered, release = Event(), Event()
    original = client_socket.map_snapshot

    def delayed(scope):
        result = original(scope)
        entered.set()
        assert release.wait(10), "Test did not release terrain worker"
        return result

    monkeypatch.setattr(client_socket, "map_snapshot", delayed)
    return entered, release


def test_devices_and_skin_are_available_before_terrain(client, session, monkeypatch):
    session.add(Computer(id=201, x=201, y=63, z=0, label="Early Scout"))
    session.commit()
    entered, release = hold_terrain(monkeypatch)
    try:
        with client.websocket_connect("/client/ws?progressive=true") as browser:
            early = browser.receive_json()
            assert early["message"] == "devices"
            assert [row["label"] for row in early["data"]["computers"]] == [
                "Early Scout"
            ]
            assert "blocks" not in early["data"]
            assert entered.wait(2)
            # A blocked map worker cannot starve unrelated account/image requests.
            assert client.get("/api/v1/auth/minecraft-profile").status_code == 200
            release.set()
            complete = browser.receive_json()
            assert complete["message"] == "snapshot"
            assert complete["data"] == {**early["data"], "blocks": []}
    finally:
        release.set()


def test_live_updates_during_terrain_load_are_replayed_after_snapshot(
    client, session, monkeypatch
):
    session.add(Block(x=5, y=63, z=0, name="minecraft:stone"))
    session.commit()
    entered, release = hold_terrain(monkeypatch)
    try:
        with client.websocket_connect("/client/ws?progressive=true") as browser:
            assert browser.receive_json()["message"] == "devices"
            assert entered.wait(2)
            with device_connect(client, 202) as turtle:
                register(turtle, label="Arrived during map load")
                turtle.send_json(
                    {
                        "message": "heartbeat",
                        "data": {
                            "x": 5,
                            "y": 63,
                            "z": 0,
                            "direction": "east",
                        },
                    }
                )
                assert turtle.receive_json()["message"] == "heartbeat"
                release.set()
                initial = browser.receive_json()
                assert initial["message"] == "snapshot"
                assert initial["data"]["blocks"][0]["x"] == 5
                registered = browser.receive_json()
                moved = browser.receive_json()
                assert registered["message"] == moved["message"] == "computer"
                assert registered["data"]["label"] == "Arrived during map load"
                assert moved["data"]["x"] == 5
    finally:
        release.set()


def test_early_device_snapshot_respects_member_privacy(client, session):
    session.add(
        User(id=2, org_id=1, username="member", role="member", password_hash=TEST_HASH)
    )
    session.add(Computer(id=210, x=210, y=63, z=0, label="Private owner device"))
    session.add(Computer(id=211, owner_id=2, x=211, y=63, z=0, label="Member device"))
    session.add(Block(x=10, y=63, z=0, name="minecraft:stone"))
    session.commit()
    assert (
        client.post(
            "/api/v1/auth/login", json={"username": "member", "password": TEST_PASSWORD}
        ).status_code
        == 200
    )
    with client.websocket_connect("/client/ws?progressive=true") as browser:
        early, complete = browser.receive_json(), browser.receive_json()
        assert early["message"] == "devices"
        assert [row["id"] for row in early["data"]["computers"]] == [211]
        assert complete["data"]["computers"] == early["data"]["computers"]
        assert complete["data"]["blocks"] == []


def test_logout_during_map_load_discards_the_pending_private_snapshot(
    client, monkeypatch
):
    entered, release = hold_terrain(monkeypatch)
    try:
        with client.websocket_connect("/client/ws?progressive=true") as browser:
            assert browser.receive_json()["message"] == "devices"
            assert entered.wait(2)
            assert client.post("/api/v1/auth/logout").status_code == 200
            release.set()
            with pytest.raises(WebSocketDisconnect) as closed:
                browser.receive_json()
            assert closed.value.code == 4003
    finally:
        release.set()


def test_first_terrain_watch_replies_without_waiting_for_the_poll(client, monkeypatch):
    first_query = Event()
    original = client_socket.stream_versions

    def observed(context, keys):
        first_query.set()
        return original(context, keys)

    monkeypatch.setattr(client_socket, "stream_versions", observed)
    monkeypatch.setattr(client_socket, "TERRAIN_WATCH_INTERVAL", 120)
    with client.websocket_connect("/client/ws?progressive=true&terrain=true") as browser:
        assert browser.receive_json()["message"] == "devices"
        browser.send_json({"generation": 1, "chunks": []})
        assert not first_query.wait(0.1), "An empty initial watch consumed the immediate response"
        browser.send_json({"generation": 2, "chunks": [{"x": 0, "y": 4, "z": 0}]})
        assert first_query.wait(5), "The initial subscription waited for the periodic poll"
        assert browser.receive_json()["data"]["generation"] == 2
