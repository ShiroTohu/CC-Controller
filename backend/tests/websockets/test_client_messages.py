"""Snapshot and end-to-end live event delivery."""
from app.models.computers import Computer
from app.models.blocks import Block
from app.models.turtle_logs import TurtleLog
from app.services import telemetry_service
from app.websockets.events import ClientEvents, StreamClosed
from sqlmodel import select
from tests.auth_helpers import device_connect


def register(socket, **overrides):
    socket.send_json({"message": "register", "data": {
        "label": "Scout", "type": "turtle", "x": 0, "y": 63, "z": 0,
        "direction": "north", **overrides,
    }})
    assert socket.receive_json()["message"] == "registered"


def test_live_position_heartbeat_logs_and_disconnect(client, session):
    with client.websocket_connect("/client/ws") as browser:
        assert browser.receive_json() == {"message": "snapshot", "data": {
            "computers": [], "blocks": [], "logs": [],
        }}
        with device_connect(client, 90) as turtle:
            register(turtle)
            event = browser.receive_json()
            assert event["data"]["online"] is True
            assert event["data"]["label"] == "Scout"
            position = {"x": -1, "y": 63, "z": 0, "direction": "west"}
            turtle.send_json({"message": "position", "data": position})
            assert browser.receive_json()["data"]["x"] == -1
            turtle.send_json({"message": "heartbeat", "data": position})
            assert turtle.receive_json()["message"] == "heartbeat"
            assert browser.receive_json()["data"]["last_online"].endswith("+00:00")
            turtle.send_json({"message": "log", "data": {"level": "error", "message": "Out of fuel"}})
            entry = browser.receive_json()
            assert entry["message"] == "log"
            assert entry["data"]["computer_id"] == 90
            assert entry["data"]["message"] == "Out of fuel"
            assert client.get("/api/v1/computers/90/logs").json() == [entry["data"]]
        assert browser.receive_json()["data"]["online"] is False
    session.expire_all()
    assert session.get(Computer, 90).x == -1


def test_reconnect_snapshot_contains_latest_state_and_logs(client):
    with device_connect(client, 91) as turtle:
        register(turtle, x=16)
        turtle.send_json({"message": "log", "data": {"message": "Ready"}})
        # Heartbeat acknowledgement is a barrier after log persistence.
        turtle.send_json({"message": "heartbeat", "data": {"x": 16, "y": 63, "z": 0, "direction": "east"}})
        turtle.receive_json()
        with client.websocket_connect("/client/ws") as browser:
            state = browser.receive_json()["data"]
            assert state["computers"][0]["direction"] == "east"
            assert state["logs"][0]["message"] == "Ready"


def test_bad_packets_do_not_kill_connection(client):
    with device_connect(client, 92) as turtle:
        for packet in ["not json", "[]", '{"message":"position","data":null}']:
            turtle.send_text(packet)
            assert turtle.receive_json()["message"] == "error"
        register(turtle)
        turtle.send_json({"message": "position", "data": {"x": "nope"}})
        assert turtle.receive_json()["message"] == "error"
        turtle.send_json({"message": "log", "data": {"level": "error", "message": "x" * 1025}})
        assert turtle.receive_json()["message"] == "error"
        register(turtle, label="Still connected")


def test_live_blocks_and_movement_clear_old_block(client, session):
    with client.websocket_connect("/client/ws") as browser:
        browser.receive_json()
        with device_connect(client, 93) as turtle:
            register(turtle)
            browser.receive_json()
            turtle.send_json({"message": "block", "data": {"x": 1, "y": 63, "z": 0, "name": "minecraft:stone"}})
            assert browser.receive_json()["message"] == "block"
            turtle.send_json({"message": "position", "data": {"x": 1, "y": 63, "z": 0, "direction": "east"}})
            assert browser.receive_json()["data"]["x"] == 1
            assert session.exec(select(Block)).all() == []


def test_log_retention_is_bounded_and_survives_connections(client, session, monkeypatch):
    monkeypatch.setattr(telemetry_service, "LOG_RETENTION", 3)
    from tests.auth_helpers import Computer as OwnedComputer
    session.add(OwnedComputer(id=94, x=94, y=63, z=0))
    session.commit()
    for number in range(5):
        telemetry_service.append_log(94, "info", str(number))
    assert [row.message for row in session.exec(select(TurtleLog).order_by(TurtleLog.id))] == ["2", "3", "4"]


def test_slow_client_queue_is_bounded():
    import asyncio
    async def exercise():
        events = ClientEvents()
        socket = object()
        from types import SimpleNamespace
        context = SimpleNamespace(scope=lambda: SimpleNamespace(allows=lambda *args: True))
        queue = events.subscribe(socket, {}, context)
        for _ in range(256):
            await events.publish("computer", {})
        assert socket not in events.clients
        assert queue.qsize() == 1
        assert queue.get_nowait() == StreamClosed(1013, "World update backlog exceeded")
    asyncio.run(exercise())


def test_heartbeat_timeout_marks_turtle_offline(client, session, monkeypatch):
    from app.core.config import get_settings
    from starlette.websockets import WebSocketDisconnect
    import pytest
    monkeypatch.setattr(get_settings(), "heartbeat_timeout", 0.2)
    with client.websocket_connect("/client/ws") as browser:
        browser.receive_json()
        with device_connect(client, 95) as turtle:
            register(turtle)
            browser.receive_json()
            with pytest.raises(WebSocketDisconnect) as closed:
                turtle.receive_json()
            assert closed.value.code == 1001
        assert browser.receive_json()["data"]["online"] is False


def test_duplicate_connection_does_not_mark_replacement_offline(client, session):
    with device_connect(client, 96) as first:
        register(first)
        with device_connect(client, 96) as second:
            register(second, label="Replacement")
            second.send_json({"message": "heartbeat", "data": {"x": 0, "y": 63, "z": 0, "direction": "south"}})
            assert second.receive_json()["message"] == "heartbeat"
            session.expire_all()
            assert session.get(Computer, 96).online is True
