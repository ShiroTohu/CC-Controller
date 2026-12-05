import importlib
from fastapi import HTTPException
import pytest
from starlette.websockets import WebSocketDisconnect
from app.core.rate_limits import rate_limits
from tests.auth_helpers import device_connect

POSE = {"x": 0, "y": 63, "z": 0, "direction": "north"}
BLOCK = {"name": "minecraft:stone", "x": 1, "y": 62, "z": 0}


def test_repeated_observation_conflicts_do_not_disconnect_or_overwrite_map(client):
    from sqlmodel import Session, select
    from app.core.database import get_engine
    from app.models.blocks import Block
    from app.models.computers import Computer
    from app.core.security import policy

    with Session(get_engine()) as session:
        config = policy(session)
        config.blocks_per_minute = 30000
        session.add(config)
        session.commit()

    with device_connect(client, 77) as socket:
        socket.send_json({"message": "register", "data": POSE})
        assert socket.receive_json()["message"] == "registered"
        for _ in range(12):
            socket.send_json(
                {
                    "message": "block",
                    "data": {**BLOCK, **{k: POSE[k] for k in ("x", "y", "z")}},
                }
            )
            reply = socket.receive_json()
            assert reply["message"] == "error"
            assert "computer occupies" in reply["data"]["message"]
        socket.send_json({"message": "heartbeat", "data": POSE})
        assert socket.receive_json()["message"] == "heartbeat"
        socket.send_json({"message": "block", "data": BLOCK})
        socket.send_json({"message": "heartbeat", "data": POSE})
        assert socket.receive_json()["message"] == "heartbeat"
        with Session(get_engine()) as session:
            device = session.get(Computer, 77)
            assert (device.x, device.y, device.z) == (0, 63, 0)
            blocks = session.exec(
                select(Block).where(Block.owner_id == device.owner_id)
            ).all()
            assert any((b.x, b.y, b.z) == (1, 62, 0) for b in blocks)
            assert not any((b.x, b.y, b.z) == (0, 63, 0) for b in blocks)


def test_obeyed_upload_backoff_is_not_a_lifetime_abuse_counter(client, monkeypatch):
    clock = [0.0]
    module = importlib.import_module("app.websockets.computer")
    monkeypatch.setattr(module, "monotonic", lambda: clock[0])
    consume = rate_limits.consume

    def limit(key, *args, **kwargs):
        if key[0] == "blocks-device":
            raise HTTPException(
                429,
                "Rate limit exceeded",
                headers={"Retry-After": "1", "X-RateLimit-Scope": "blocks-device"},
            )
        return consume(key, *args, **kwargs)

    monkeypatch.setattr(rate_limits, "consume", limit)
    with device_connect(client, 77) as socket:
        socket.send_json({"message": "register", "data": POSE})
        assert socket.receive_json()["message"] == "registered"
        for _ in range(12):
            clock[0] += 2
            socket.send_json({"message": "block", "data": BLOCK})
            reply = socket.receive_json()
            assert (
                reply["message"] == "throttled"
                and reply["data"]["limit"] == "blocks-device"
            )
            socket.send_json({"message": "heartbeat", "data": POSE})
            assert socket.receive_json()["message"] == "heartbeat"
        # Flooding during one advertised backoff still closes after the bounded
        # in-flight batch grace and ten subsequent violations.
        for _ in range(14):
            socket.send_json({"message": "block", "data": BLOCK})
            assert socket.receive_json()["message"] == "throttled"
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
        assert closed.value.code == 1008
        assert "blocks-device" in closed.value.reason


def test_repeated_invalid_uploads_still_disconnect_with_the_packet_category(client):
    with device_connect(client, 77) as socket:
        socket.send_json({"message": "register", "data": POSE})
        assert socket.receive_json()["message"] == "registered"
        for _ in range(10):
            socket.send_json(
                {"message": "position", "data": {**POSE, "direction": "invalid"}}
            )
            assert socket.receive_json()["message"] == "error"
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
        assert (
            closed.value.code == 1008
            and "invalid position packet" in closed.value.reason
        )
