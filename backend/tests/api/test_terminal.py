from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlmodel import select

from tests.auth_helpers import Computer, device_connect
from tests.conftest import TEST_HASH, TEST_PASSWORD
from app.models.auth import AuditEvent, Organisation, User
from app.websockets.manager import computer_manager

URL = "/api/v1/computers/77/terminal?world_id=1&dimension=minecraft:overworld"


def register(socket, *, ready=True, supported=True):
    socket.send_json(
        {
            "message": "register",
            "data": {
                "x": 77, "y": 63, "z": 0, "direction": "north",
                "program_status": "idle",
                "terminal_ready": ready,
                **({"terminal_control": 1} if supported else {}),
            },
        }
    )
    return socket.receive_json()["data"]


def test_owner_command_waits_for_matching_reply_and_reserves_turtle(client, session):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        assert register(socket)["terminal_ready"] is True
        request = pool.submit(client.post, URL, json={"command": 'echo "hello turtle"'})
        frame = socket.receive_json()
        assert frame["message"] == "terminal_command"
        assert frame["data"]["command"] == 'echo "hello turtle"'
        assert not request.done()
        assert client.post(URL, json={"command": "dir"}).status_code == 409
        assert client.post(
            URL.replace("/terminal?", "/program?"),
            json={"program": "explorer", "action": "start"},
        ).status_code == 409
        data = {"status": "ok", "output": "hello turtle", "truncated": False}
        socket.send_json({"message": "terminal_result", "data": {**data, "request_id": "a" * 32}})
        assert not request.done()
        data["request_id"] = frame["data"]["request_id"]
        socket.send_json({"message": "terminal_result", "data": data})
        result = request.result(timeout=5)
        assert result.status_code == 200, result.text
        assert result.headers["Cache-Control"] == "no-store"
        assert result.json() == data
        assert not computer_manager.terminal.active(77)
        audit = session.exec(
            select(AuditEvent).where(AuditEvent.action == "terminal_command_requested")
        ).all()
        assert audit and {row.target for row in audit} == {"77"}


@pytest.mark.parametrize("command", ["", "   ", "dir\nls", "\ndir", "x" * 513])
def test_rejects_invalid_command_lines(client, command):
    assert client.post(URL, json={"command": command}).status_code == 422


def test_anonymous_terminal_request_requires_login(anonymous_client):
    assert anonymous_client.post(URL, json={"command": "dir"}).status_code == 401


def test_terminal_is_owner_only_even_with_shared_control(client, session):
    with device_connect(client, 77) as socket:
        register(socket)
        assert client.post(
            URL.replace("overworld", "the_nether"), json={"command": "dir"}
        ).status_code == 404
        org = session.get(Organisation, 1)
        org.share_turtles = org.share_control = True
        session.add(org)
        session.add(
            User(id=2, org_id=1, username="member", password_hash=TEST_HASH, role="member")
        )
        session.commit()
        assert client.post(
            "/api/v1/auth/login", json={"username": "member", "password": TEST_PASSWORD}
        ).status_code == 200
        client.headers["X-CSRF-Token"] = client.cookies["cc_csrf"]
        assert client.post(URL, json={"command": "dir"}).status_code == 403


def test_busy_offline_and_legacy_turtles_do_not_queue_commands(client, session):
    session.add(Computer(id=77, type="turtle", x=77, y=63, z=0))
    session.commit()
    assert client.post(URL, json={"command": "dir"}).status_code == 409
    with device_connect(client, 77) as socket:
        assert register(socket, supported=False)["terminal_control"] is False
        assert "Update" in client.post(URL, json={"command": "dir"}).text
    with device_connect(client, 77) as socket:
        assert register(socket, ready=False)["terminal_ready"] is False
        result = client.post(URL, json={"command": "dir"})
        assert result.status_code == 409 and "idle" in result.text
    assert not computer_manager.terminal.active(77)
