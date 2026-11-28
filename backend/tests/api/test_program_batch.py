from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import HTTPException

from app.models.auth import User
from app.models.computers import Computer as ComputerModel
from app.websockets.manager import computer_manager
from tests.auth_helpers import Computer, device_connect
from tests.conftest import TEST_HASH

URL = "/api/v1/computers/program-batch?world_id=1&dimension=minecraft:overworld"


def register(socket, computer_id):
    socket.send_json(
        {
            "message": "register",
            "data": {
                "x": computer_id,
                "y": 63,
                "z": 0,
                "direction": "north",
                "program_control": 1,
                "program_status": "idle",
            },
        }
    )
    assert socket.receive_json()["message"] == "registered"


def test_each_selected_turtle_must_acknowledge(client):
    with (
        device_connect(client, 77) as first,
        device_connect(client, 78) as second,
        ThreadPoolExecutor() as pool,
    ):
        register(first, 77)
        register(second, 78)
        request = pool.submit(
            client.post,
            URL,
            json={"computer_ids": [77, 78], "program": "explorer", "action": "start"},
        )
        ids = []
        for socket in (first, second):
            command = socket.receive_json()
            assert command["message"] == "program_control"
            ids.append(command["data"]["request_id"])
            socket.send_json(
                {
                    "message": "program_result",
                    "data": {"request_id": ids[-1], "status": "accepted"},
                }
            )
        response = request.result(timeout=3)
        assert response.status_code == 200, response.text
        assert [row["computer_id"] for row in response.json()["results"]] == [77, 78]
        assert all(row["status"] == "accepted" for row in response.json()["results"])
        assert len(set(ids)) == 2


def test_partial_failures_are_explicit(client, session, monkeypatch):
    for id in (77, 78):
        session.add(Computer(id=id, type="turtle", x=id, y=63, z=0))
    session.commit()

    async def request(computer_id, action):
        if computer_id == 78:
            raise HTTPException(504, "No acknowledgement; outcome unknown")
        return {
            "computer_id": computer_id,
            "status": "accepted",
            "request_id": "a" * 32,
        }

    monkeypatch.setattr(computer_manager, "request_program", request)
    response = client.post(
        URL, json={"computer_ids": [77, 78], "program": "explorer", "action": "start"}
    )
    assert response.status_code == 200
    results = response.json()["results"]
    assert results[0]["status"] == "accepted"
    assert results[1]["status"] == "error" and results[1]["status_code"] == 504
    assert "unknown" in results[1]["detail"]


@pytest.mark.parametrize(
    "ids,change,code",
    [
        ([77, 999], None, 404),
        ([77, 78], "owner", 403),
        ([77, 78], "type", 409),
        ([77, 78], "dimension", 404),
    ],
)
def test_entire_selection_is_authorized_before_any_command(
    client, session, monkeypatch, ids, change, code
):
    session.add(
        User(id=2, org_id=1, username="other", password_hash=TEST_HASH, role="member")
    )
    for id in (77, 78):
        session.add(Computer(id=id, type="turtle", x=id, y=63, z=0))
    session.commit()
    row = session.get(ComputerModel, 78)
    if change == "owner":
        row.owner_id = 2
    if change == "type":
        row.type = "computer"
    if change == "dimension":
        row.dimension = "minecraft:the_nether"
    session.add(row)
    session.commit()
    called = []

    async def request(id, action):
        called.append(id)

    monkeypatch.setattr(computer_manager, "request_program", request)
    response = client.post(
        URL, json={"computer_ids": ids, "program": "explorer", "action": "start"}
    )
    assert response.status_code == code, response.text
    assert called == []


@pytest.mark.parametrize(
    "body",
    [
        {"computer_ids": [], "program": "explorer", "action": "start"},
        {"computer_ids": [77, 77], "program": "explorer", "action": "start"},
        {"computer_ids": list(range(1, 52)), "program": "explorer", "action": "start"},
        {"computer_ids": [True], "program": "explorer", "action": "start"},
        {"computer_ids": [77], "program": "shell", "action": "start"},
        {"computer_ids": [77], "program": "explorer", "action": "start", "code": "bad"},
    ],
)
def test_batch_is_bounded_and_allowlisted(client, body):
    assert client.post(URL, json=body).status_code == 422


def test_batch_requires_login(anonymous_client):
    assert (
        anonymous_client.post(
            URL, json={"computer_ids": [77], "program": "explorer", "action": "start"}
        ).status_code
        == 401
    )


def test_batch_requires_csrf(client):
    client.headers["X-CSRF-Token"] = "invalid"
    assert (
        client.post(
            URL, json={"computer_ids": [77], "program": "explorer", "action": "start"}
        ).status_code
        == 403
    )


def test_batch_handles_more_than_the_single_request_burst(client, session, monkeypatch):
    ids = list(range(77, 83))
    for id in ids:
        session.add(Computer(id=id, type="turtle", x=id, y=63, z=0))
    session.commit()
    called = []

    async def request(id, action):
        called.append(id)
        return {"computer_id": id, "request_id": "a" * 32, "status": "accepted"}

    monkeypatch.setattr(computer_manager, "request_program", request)
    response = client.post(
        URL, json={"computer_ids": ids, "program": "explorer", "action": "start"}
    )
    assert response.status_code == 200, response.text
    assert sorted(called) == ids
