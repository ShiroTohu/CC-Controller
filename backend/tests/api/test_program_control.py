import asyncio
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import HTTPException
from sqlmodel import select

from app.models.auth import AuditEvent, Organisation, User
from app.websockets.manager import ComputerConnectionManager, computer_manager
from tests.auth_helpers import Computer, device_connect
from tests.conftest import TEST_HASH, TEST_PASSWORD

POSE = {"x": 77, "y": 63, "z": 0, "direction": "north"}
URL = "/api/v1/computers/77/program?world_id=1&dimension=minecraft:overworld"


def register(socket, *, supported=True):
    socket.send_json(
        {
            "message": "register",
            "data": {
                **POSE,
                **(
                    {"program_control": 1, "program_status": "idle"}
                    if supported
                    else {}
                ),
            },
        }
    )
    return socket.receive_json()


def test_start_and_pause_require_turtle_acknowledgement(client, session):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        assert register(socket)["data"]["program_control"] is True
        for action, status in (("start", "accepted"), ("pause", "pausing")):
            request = executor.submit(
                client.post, URL, json={"program": "explorer", "action": action}
            )
            command = socket.receive_json()
            assert command["message"] == "program_control"
            assert (
                command["data"]["program"] == "explorer"
                and command["data"]["action"] == action
            )
            assert not request.done()
            socket.send_json(
                {
                    "message": "program_result",
                    "data": {
                        "request_id": command["data"]["request_id"],
                        "status": status,
                    },
                }
            )
            response = request.result(timeout=3)
            assert response.status_code == 200, response.text
            assert response.json()["status"] == status
            assert response.json()["request_id"] == command["data"]["request_id"]
        actions = [row.action for row in session.exec(select(AuditEvent)).all()]
        assert (
            "explorer_start_requested" in actions
            and "explorer_start_accepted" in actions
        )
        assert "explorer_pause_pausing" in actions


@pytest.mark.parametrize(
    "body",
    [
        {"program": "shell", "action": "start"},
        {"program": "explorer", "action": "reboot"},
        {"program": "explorer", "action": "start", "code": "turtle.dig()"},
    ],
)
def test_arbitrary_programs_actions_and_source_are_rejected(client, body):
    assert client.post(URL, json=body).status_code == 422


def test_offline_and_legacy_clients_do_not_queue_commands(client, session):
    session.add(Computer(id=77, type="turtle", x=77, y=63, z=0))
    session.commit()
    assert (
        client.post(URL, json={"program": "explorer", "action": "start"}).status_code
        == 409
    )
    with device_connect(client, 77) as socket:
        assert register(socket, supported=False)["data"]["program_control"] is False
        response = client.post(URL, json={"program": "explorer", "action": "start"})
        assert response.status_code == 409 and "Update" in response.text
    assert 77 not in computer_manager._program_pending


@pytest.mark.parametrize(
    "status,code",
    [
        ("busy", 409),
        ("expired", 409),
        ("unsupported", 409),
        ("error", 409),
        ("idle", 502),
    ],
)
def test_rejected_or_inconsistent_acknowledgements_are_not_success(
    client, status, code
):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        request = executor.submit(
            client.post, URL, json={"program": "explorer", "action": "start"}
        )
        command = socket.receive_json()["data"]
        socket.send_json(
            {
                "message": "program_result",
                "data": {"request_id": command["request_id"], "status": status},
            }
        )
        assert request.result(timeout=3).status_code == code
        assert 77 not in computer_manager._program_pending


def test_anonymous_program_requests_require_login(anonymous_client):
    assert (
        anonymous_client.post(
            URL, json={"program": "explorer", "action": "start"}
        ).status_code
        == 401
    )


def test_non_turtles_cannot_receive_program_controls(client, session):
    session.add(Computer(id=77, type="computer", x=77, y=63, z=0))
    session.commit()
    response = client.post(URL, json={"program": "explorer", "action": "start"})
    assert response.status_code == 409 and "only supported on turtles" in response.text


def test_control_requires_csrf_scope_and_shared_control(client, session):
    with device_connect(client, 77) as socket:
        register(socket)
        session.add(
            User(
                id=2,
                org_id=1,
                username="member",
                password_hash=TEST_HASH,
                role="member",
            )
        )
        org = session.get(Organisation, 1)
        org.share_turtles = True
        session.add(org)
        session.commit()
        login = client.post(
            "/api/v1/auth/login", json={"username": "member", "password": TEST_PASSWORD}
        )
        assert login.status_code == 200
        client.headers["X-CSRF-Token"] = client.cookies["cc_csrf"]
        assert (
            client.post(
                URL, json={"program": "explorer", "action": "start"}
            ).status_code
            == 403
        )
        org.share_control = True
        session.add(org)
        session.commit()
        with ThreadPoolExecutor() as executor:
            request = executor.submit(
                client.post, URL, json={"program": "explorer", "action": "start"}
            )
            command = socket.receive_json()["data"]
            socket.send_json(
                {
                    "message": "program_result",
                    "data": {"request_id": command["request_id"], "status": "accepted"},
                }
            )
            assert request.result(timeout=3).status_code == 200
        assert (
            client.post(
                URL.replace("overworld", "the_nether"),
                json={"program": "explorer", "action": "start"},
            ).status_code
            == 404
        )
        client.headers["X-CSRF-Token"] = "wrong"
        assert (
            client.post(
                URL, json={"program": "explorer", "action": "start"}
            ).status_code
            == 403
        )


def test_manager_fences_acknowledgements_and_clears_pending_on_disconnect(monkeypatch):
    async def scenario():
        manager = ComputerConnectionManager()

        class Socket:
            def __init__(self):
                self.messages = asyncio.Queue()

            async def accept(self):
                pass

            async def send_json(self, message):
                await self.messages.put(message)

        first, other, replacement = Socket(), Socket(), Socket()
        await manager.connect(1, first)
        manager.set_program_info(1, first, supported=True, status="idle")
        request = asyncio.create_task(manager.request_program(1, "start"))
        command = (await first.messages.get())["data"]
        manager.acknowledge_program(1, other, command["request_id"], "accepted")
        manager.acknowledge_program(1, first, "0" * 32, "accepted")
        assert not manager._program_pending[1][2].done()
        with pytest.raises(HTTPException) as busy:
            await manager.request_program(1, "start")
        assert busy.value.status_code == 409
        await manager.connect(1, replacement)
        with pytest.raises(HTTPException) as changed:
            await request
        assert changed.value.status_code == 503
        assert not manager.program_info(1)["program_control"]
        manager.set_program_info(1, replacement, supported=True)
        assert not await manager.disconnect(1, first)
        manager.acknowledge_program(1, first, command["request_id"], "accepted")
        monkeypatch.setattr("app.websockets.manager.PROGRAM_ACK_SECONDS", 0.01)
        with pytest.raises(HTTPException) as timeout:
            await manager.request_program(1, "start")
        assert timeout.value.status_code == 504
        assert not manager._program_pending
        await manager.disconnect(1, replacement)
        assert not manager.program_info(1)["program_control"]

    asyncio.run(scenario())
