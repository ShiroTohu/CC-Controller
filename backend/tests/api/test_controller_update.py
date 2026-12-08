from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack

import pytest
from app.core.rate_limits import rate_limits
from app.websockets.manager import computer_manager
from tests.auth_helpers import Computer, device_connect

URL = "/api/v1/computers/77/update?world_id=1&dimension=minecraft:overworld"
BATCH = URL.replace("/77/update", "/update-batch")
POSE = {"x": 77, "y": 63, "z": 0, "direction": "north"}


def register(socket, **extra):
    socket.send_json(
        {
            "message": "register",
            "data": {**POSE, "program_control": 1, "program_status": "idle", **extra},
        }
    )
    return socket.receive_json()["data"]


@pytest.mark.parametrize("device_type", ["turtle", "gps"])
def test_update_availability_and_owner_confirmed_delivery(client, device_type):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        row = register(
            socket, type=device_type, update_control=1, update_available=True
        )
        assert row["update_available"] and row["update_control"]
        pending = pool.submit(client.post, URL)
        command = socket.receive_json()
        assert command["message"] == "program_control"
        assert (
            command["data"]["program"] == "controller"
            and command["data"]["action"] == "update"
        )
        socket.send_json(
            {
                "message": "program_result",
                "data": {
                    "request_id": command["data"]["request_id"],
                    "status": "accepted",
                },
            }
        )
        response = pending.result(timeout=3)
        assert response.status_code == 200 and response.json()["status"] == "accepted"
    assert not computer_manager.program_info(77)["update_available"]
    assert not computer_manager.program_info(77)["update_control"]


def test_old_and_busy_controllers_cannot_update(client):
    with device_connect(client, 77) as socket:
        register(socket)
        response = client.post(URL)
        assert response.status_code == 409 and "manually once" in response.text


def test_update_refuses_busy_turtle_without_sending_a_command(client):
    with device_connect(client, 77) as socket:
        register(socket, update_control=1, program_status="exploring")
        response = client.post(URL)
        assert response.status_code == 409 and "idle" in response.text


def test_update_owner_gate(client, session):
    from app.models.computers import Computer

    with device_connect(client, 77) as socket:
        register(socket, update_control=1)
        row = session.get(Computer, 77)
        row.owner_id = 2
        session.add(row)
        session.commit()
        assert client.post(URL).status_code in (403, 404)


def test_batch_updates_more_than_four_and_reports_individual_failures(client, session):
    with ExitStack() as stack, ThreadPoolExecutor() as pool:
        sockets = {}
        for computer_id in range(77, 82):
            socket = stack.enter_context(device_connect(client, computer_id))
            register(socket, update_control=1, update_available=True)
            sockets[computer_id] = socket
        session.add_all([
            Computer(id=82, type="turtle", x=82, y=63, z=0),
            Computer(id=83, type="turtle", x=83, y=63, z=0),
        ])
        session.commit()
        rate_limits.consume(("controller-update-device", 83), 6, burst=1)

        # An unavailable turtle in the middle must not interrupt later updates.
        ids = [77, 82, 78, 79, 83, 80, 81]
        pending = pool.submit(client.post, BATCH, json={"computer_ids": ids})
        for computer_id, socket in sockets.items():
            command = socket.receive_json()
            assert command["message"] == "program_control"
            assert command["data"]["program"] == "controller"
            assert command["data"]["action"] == "update"
            socket.send_json({"message": "program_result", "data": {
                "request_id": command["data"]["request_id"], "status": "accepted",
            }})
        response = pending.result(timeout=3)

    assert response.status_code == 200, response.text
    results = response.json()["results"]
    assert [row["computer_id"] for row in results] == ids
    assert [row["computer_id"] for row in results if row["status"] == "accepted"] == list(sockets)
    assert results[1]["status_code"] == 409 and "offline" in results[1]["detail"]
    assert results[4]["status_code"] == 429 and results[4]["retry_after"] > 0


def test_batch_rejects_unowned_or_out_of_scope_selection_before_delivery(client, session, monkeypatch):
    session.add_all([
        Computer(id=77, type="turtle", x=77, y=63, z=0),
        Computer(id=78, type="turtle", x=78, y=63, z=0, owner_id=2),
        Computer(id=79, type="turtle", x=79, y=63, z=0, dimension="minecraft:the_nether"),
    ])
    session.commit()

    async def unexpected_delivery(*args):
        pytest.fail("Command delivered before the whole selection was authorized")

    monkeypatch.setattr(computer_manager, "request_program", unexpected_delivery)
    assert client.post(BATCH, json={"computer_ids": [77, 78]}).status_code == 403
    assert client.post(BATCH, json={"computer_ids": [77, 79]}).status_code == 404
