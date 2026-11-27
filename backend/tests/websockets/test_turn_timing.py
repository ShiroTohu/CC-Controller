import pytest
from pydantic import ValidationError

from app.models.computers import Computer
from app.schemas.telemetry import PositionMessage, RegisterMessage
from app.websockets.computer import update_computer
from tests.auth_helpers import device_connect


@pytest.mark.parametrize("duration", [0, -1, 60001, 0.5, "400", True])
def test_invalid_turn_duration_is_rejected(duration):
    with pytest.raises(ValidationError):
        PositionMessage(x=0, y=63, z=0, direction="north", turn_duration_ms=duration)


def test_turn_timing_is_optional_for_old_clients():
    assert PositionMessage(x=0, y=63, z=0, direction="north").turn_duration_ms is None


def test_turn_timing_round_trips_without_database_migration(client, session):
    with device_connect(client, 71) as socket:
        socket.send_json(
            {
                "message": "register",
                "data": {
                    "x": 0,
                    "y": 63,
                    "z": 0,
                    "direction": "north",
                    "turn_duration_ms": 800,
                },
            }
        )
        registered = socket.receive_json()
        assert registered["message"] == "registered"
        assert registered["data"]["turn_duration_ms"] == 800
        position = PositionMessage(
            x=0, y=63, z=0, direction="east", turn_duration_ms=200
        )
        result = update_computer(71, position.model_dump())
        assert result["turn_duration_ms"] == 200 and result["direction"] == "east"
        row = session.get(Computer, 71)
        session.refresh(row)
        assert "turn_duration_ms" not in row.model_dump(), (
            "timing is only a live rendering hint"
        )
        assert "turn_duration_ms" not in update_computer(71)
        assert (
            RegisterMessage(
                x=0, y=63, z=0, direction="east", turn_duration_ms=400
            ).turn_duration_ms
            == 400
        )
