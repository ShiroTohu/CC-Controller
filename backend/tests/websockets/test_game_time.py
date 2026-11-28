import asyncio
import pytest
from pydantic import ValidationError
from app.schemas.telemetry import PositionMessage
from app.websockets.manager import ComputerConnectionManager, computer_manager
from tests.auth_helpers import device_connect

POSE = dict(x=0, y=63, z=0, direction="north")


@pytest.mark.parametrize("value", [-1, 24, True, "12", float("nan"), float("inf")])
def test_game_time_rejects_invalid_hours(value):
    with pytest.raises(ValidationError):
        PositionMessage(**POSE, game_time=value)


def test_clock_reports_are_connection_local_and_old_clients_work(client):
    with device_connect(client, 73) as socket:
        socket.send_json({"message": "register", "data": {**POSE, "game_time": 12.5}})
        data = socket.receive_json()["data"]
        assert data["game_time"] == 12.5
        assert isinstance(data["game_time_observed_at"], int)
        socket.send_json({"message": "heartbeat", "data": {**POSE, "game_time": 0}})
        assert socket.receive_json()["message"] == "heartbeat"
        assert computer_manager.game_time_info(73)["game_time"] == 0
        socket.send_json({"message": "heartbeat", "data": POSE})
        assert socket.receive_json()["message"] == "heartbeat"
        assert computer_manager.game_time_info(73) == {}
    assert computer_manager.game_time_info(73) == {}


def test_replaced_connection_cannot_overwrite_or_clear_clock():
    class Socket:
        async def accept(self):
            pass

    async def check():
        manager = ComputerConnectionManager()
        first, second = Socket(), Socket()
        await manager.connect(1, first)
        manager.set_game_time(1, first, 6)
        await manager.connect(1, second)
        assert manager.game_time_info(1) == {}
        manager.set_game_time(1, second, 18)
        manager.set_game_time(1, first, 12)
        await manager.disconnect(1, first)
        assert manager.game_time_info(1)["game_time"] == 18
        await manager.disconnect(1, second)
        assert manager.game_time_info(1) == {}

    asyncio.run(check())
