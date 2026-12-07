import asyncio
from concurrent.futures import ThreadPoolExecutor
import pytest
from fastapi import HTTPException
from app.schemas.manual_control import ManualRequest, ManualResult
from app.websockets.manager import ComputerConnectionManager
from tests.auth_helpers import Computer, device_connect
from app.models.auth import Organisation, User
from tests.conftest import TEST_HASH, TEST_PASSWORD
from app.core.rate_limits import rate_limits, MANUAL_FRAME_LIMIT, MANUAL_TELEMETRY_LIMIT

URL = "/api/v1/computers/77/manual?world_id=1&dimension=minecraft:overworld"
POSE = {"x": 77, "y": 63, "z": 0, "direction": "north"}


def test_route_inspection_persists_neighbours_before_returning_ack(client, session):
    from app.models.blocks import Block
    from sqlmodel import select

    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        register(socket)
        response = action(client, socket, pool, {"action": "begin"}, "ready")
        token = response.json()["session_id"]
        pending = pool.submit(
            client.post, URL, json={"action": "inspect", "session_id": token}
        )
        command = socket.receive_json()
        assert command["data"]["action"] == "inspect"
        rows = [{"x": 77, "y": 63, "z": -1, "name": "minecraft:stone"}]
        socket.send_json(
            {
                "message": "manual_result",
                "data": {
                    "request_id": command["data"]["request_id"],
                    "status": "ok",
                    "position": POSE,
                    "observations": rows,
                },
            }
        )
        response = pending.result(timeout=3)
        assert response.status_code == 200, response.text
        assert response.json()["observations"][0]["name"] == "minecraft:stone"
        assert response.json()["position"]["direction"] == "north"
        session.expire_all()
        assert (
            session.exec(select(Block).where(Block.x == 77, Block.z == -1)).one().name
            == "minecraft:stone"
        )


def test_throttled_route_inspection_returns_retry_after_without_losing_lease(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        register(socket)
        token = action(client, socket, pool, {"action": "begin"}, "ready").json()[
            "session_id"
        ]
        rate_limits.consume(("blocks-device", 77), 300, burst=10, amount=10)
        body = {"action": "inspect", "session_id": token}
        pending = pool.submit(client.post, URL, json=body)
        command = socket.receive_json()
        assert command["data"]["action"] == "inspect"
        socket.send_json(
            {
                "message": "manual_result",
                "data": {
                    "request_id": command["data"]["request_id"],
                    "status": "ok",
                    "position": POSE,
                    "observations": [
                        {"x": 77, "y": 63, "z": -1, "name": "minecraft:air"},
                        {"x": 77, "y": 64, "z": 0, "name": "minecraft:air"},
                        {"x": 77, "y": 62, "z": 0, "name": "minecraft:air"},
                    ],
                },
            }
        )
        response = pending.result(timeout=3)
        assert response.status_code == 429, response.text
        assert int(response.headers["Retry-After"]) >= 1
        assert action(
            client, socket, pool, {"action": "end", "session_id": token}, "released"
        ).status_code == 200


def register(socket, status="idle", supported=True):
    socket.send_json(
        {
            "message": "register",
            "data": {
                **POSE,
                "program_control": 1,
                "program_status": status,
                **({"manual_control": 1} if supported else {}),
            },
        }
    )
    return socket.receive_json()


def action(client, socket, executor, body, status, detail=""):
    request = executor.submit(client.post, URL, json=body)
    command = socket.receive_json()
    assert command["message"] == "manual_control"
    assert command["data"]["action"] == body["action"]
    if body["action"] == "calibrate":
        assert command["data"]["position"] == body["position"]
    assert not request.done()
    socket.send_json(
        {
            "message": "manual_result",
            "data": {
                "request_id": command["data"]["request_id"],
                "status": status,
                "detail": detail,
            },
        }
    )
    response = request.result(timeout=3)
    return response


def test_position_correction_uses_an_owned_idle_lease_and_validated_device_command(
    client,
):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        register(socket)
        corrected = {"x": -23, "y": 64, "z": 19, "direction": "east"}
        assert (
            client.post(
                URL,
                json={
                    "action": "calibrate",
                    "session_id": "a" * 32,
                    "position": corrected,
                },
            ).status_code
            == 409
        )
        token = action(client, socket, pool, {"action": "begin"}, "ready").json()[
            "session_id"
        ]
        for invalid in [
            {**corrected, "x": True},
            {**corrected, "x": 1.5},
            {**corrected, "x": 30000001},
            {**corrected, "direction": "up"},
        ]:
            assert (
                client.post(
                    URL,
                    json={
                        "action": "calibrate",
                        "session_id": token,
                        "position": invalid,
                    },
                ).status_code
                == 422
            )
        assert (
            client.post(
                URL, json={"action": "ping", "session_id": token, "position": corrected}
            ).status_code
            == 422
        )
        assert (
            action(
                client,
                socket,
                pool,
                {"action": "calibrate", "session_id": token, "position": corrected},
                "ok",
            ).status_code
            == 200
        )
        assert (
            action(
                client, socket, pool, {"action": "end", "session_id": token}, "released"
            ).status_code
            == 200
        )


def test_manual_actions_are_acknowledged_allowlisted_and_exclusive(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        assert register(socket)["data"]["manual_control"] is True
        begun = action(client, socket, pool, {"action": "begin"}, "ready")
        assert begun.status_code == 200 and begun.headers["cache-control"] == "no-store"
        token = begun.json()["session_id"]
        assert client.post(URL, json={"action": "begin"}).status_code == 409
        program = URL.replace("/manual?", "/program?")
        assert (
            client.post(
                program, json={"program": "explorer", "action": "start"}
            ).status_code
            == 409
        )
        for movement in ["forward", "back", "turnLeft", "turnRight", "up", "down"]:
            result = action(
                client, socket, pool, {"action": movement, "session_id": token}, "ok"
            )
            assert result.status_code == 200
        assert (
            action(
                client, socket, pool, {"action": "end", "session_id": token}, "released"
            ).status_code
            == 200
        )


@pytest.mark.parametrize(
    "body",
    [
        {"action": "dig"},
        {"action": "forward"},
        {"action": "begin", "code": "turtle.forward()"},
        {"action": "begin", "session_id": "a" * 32},
    ],
)
def test_manual_rejects_source_and_missing_or_extra_sessions(client, body):
    assert client.post(URL, json=body).status_code == 422


def test_manual_requires_idle_capability_and_online_connection(client, session):
    session.add(Computer(id=77, type="turtle", x=77, y=63, z=0))
    session.commit()
    assert client.post(URL, json={"action": "begin"}).status_code == 409
    with device_connect(client, 77) as socket:
        register(socket, supported=False)
        assert client.post(URL, json={"action": "begin"}).status_code == 409
    with device_connect(client, 77) as socket:
        register(socket, status="pausing")
        response = client.post(URL, json={"action": "begin"})
        assert response.status_code == 409 and "finish" in response.text


def test_manual_requires_login(anonymous_client):
    assert anonymous_client.post(URL, json={"action": "begin"}).status_code == 401


def test_manual_requires_csrf_and_scope(client):
    with device_connect(client, 77) as socket:
        register(socket)
        assert (
            client.post(
                URL.replace("overworld", "the_nether"), json={"action": "begin"}
            ).status_code
            == 404
        )
        client.headers["X-CSRF-Token"] = "wrong"
        assert client.post(URL, json={"action": "begin"}).status_code == 403


def test_manual_requires_control_permission_not_just_visibility(client, session):
    with device_connect(client, 77) as socket:
        register(socket)
        session.add(
            User(
                id=2,
                org_id=1,
                username="observer",
                password_hash=TEST_HASH,
                role="member",
            )
        )
        org = session.get(Organisation, 1)
        org.share_turtles = True
        org.share_control = False
        session.add(org)
        session.commit()
        assert (
            client.post(
                "/api/v1/auth/login",
                json={"username": "observer", "password": TEST_PASSWORD},
            ).status_code
            == 200
        )
        client.headers["X-CSRF-Token"] = client.cookies["cc_csrf"]
        assert client.post(URL, json={"action": "begin"}).status_code == 403


def test_manual_immediate_pose_frame_budget_only_applies_during_a_lease(
    client, monkeypatch
):
    budgets = []
    telemetry = []
    consume = rate_limits.consume

    def observe(key, limit, *args, **kwargs):
        if key == ("device-frames", 77):
            budgets.append(limit)
        if key == ("telemetry", 77):
            telemetry.append(limit)
        return consume(key, limit, *args, **kwargs)

    monkeypatch.setattr(rate_limits, "consume", observe)
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        register(socket)
        token = action(client, socket, pool, {"action": "begin"}, "ready").json()[
            "session_id"
        ]
        assert budgets[0] == 1000 and budgets[-1] == MANUAL_FRAME_LIMIT
        assert telemetry[0] == 600 and telemetry[-1] == MANUAL_TELEMETRY_LIMIT
        assert (
            action(
                client, socket, pool, {"action": "end", "session_id": token}, "released"
            ).status_code
            == 200
        )
        socket.send_json({"message": "heartbeat", "data": POSE})
        assert socket.receive_json()["message"] == "heartbeat"
        assert budgets[-1] == 1000
        assert telemetry[-1] == 600


def test_manual_blocked_action_is_explicit_and_wrong_token_cannot_move(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        register(socket)
        token = action(client, socket, pool, {"action": "begin"}, "ready").json()[
            "session_id"
        ]
        assert (
            client.post(
                URL, json={"action": "forward", "session_id": "0" * 32}
            ).status_code
            == 409
        )
        blocked = action(
            client,
            socket,
            pool,
            {"action": "forward", "session_id": token},
            "blocked",
            "Movement obstructed",
        )
        assert blocked.status_code == 200 and blocked.json()["status"] == "blocked"
        assert "obstructed" in blocked.json()["detail"]


def test_manual_manager_fences_sessions_requests_connections_and_timeouts(monkeypatch):
    async def scenario():
        manager = ComputerConnectionManager()

        class Socket:
            def __init__(self):
                self.messages = asyncio.Queue()

            async def accept(self):
                pass

            async def send_json(self, message):
                await self.messages.put(message)

        first, other = Socket(), Socket()
        await manager.connect(1, first)
        manager.set_program_info(1, first, supported=True, status="idle")
        manager.manual.set_supported(1, first, True)
        request = asyncio.create_task(
            manager.manual.request(1, 7, ManualRequest(action="begin"))
        )
        command = (await first.messages.get())["data"]
        manager.manual.acknowledge(
            1, other, ManualResult(request_id=command["request_id"], status="ready")
        )
        manager.manual.acknowledge(
            1, first, ManualResult(request_id="0" * 32, status="ready")
        )
        assert not request.done()
        manager.manual.acknowledge(
            1, first, ManualResult(request_id=command["request_id"], status="ready")
        )
        token = (await request)["session_id"]
        with pytest.raises(HTTPException):
            await manager.manual.request(
                1, 8, ManualRequest(action="forward", session_id=token)
            )
        move = asyncio.create_task(
            manager.manual.request(
                1, 7, ManualRequest(action="forward", session_id=token)
            )
        )
        moving_command = (await first.messages.get())["data"]
        with pytest.raises(HTTPException):
            await manager.manual.request(
                1, 7, ManualRequest(action="back", session_id=token)
            )
        # Even an acknowledgement delivered just before replacement cannot
        # complete an old controller against the new connection's lease.
        manager.manual.acknowledge(
            1, first, ManualResult(request_id=moving_command["request_id"], status="ok")
        )
        await manager.connect(1, other)
        with pytest.raises(HTTPException) as disconnected:
            await move
        assert disconnected.value.status_code == 503
        assert not manager.manual.active(1) and not manager.manual.supported(1)
        manager.set_program_info(1, other, supported=True, status="idle")
        manager.manual.set_supported(1, other, True)
        monkeypatch.setattr("app.websockets.manual_control.ACK_SECONDS", 0.01)
        with pytest.raises(HTTPException) as timeout:
            await manager.manual.request(1, 7, ManualRequest(action="begin"))
        assert timeout.value.status_code == 504 and not manager.manual._pending
        monkeypatch.setattr(
            "app.websockets.manual_control.monotonic", lambda: float("inf")
        )
        assert not manager.manual.active(1)

    asyncio.run(scenario())
