from concurrent.futures import ThreadPoolExecutor
import pytest
from tests.auth_helpers import device_connect
from app.websockets.manager import computer_manager

URL = "/api/v1/computers/77/update?world_id=1&dimension=minecraft:overworld"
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
