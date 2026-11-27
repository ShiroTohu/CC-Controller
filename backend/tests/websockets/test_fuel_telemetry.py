import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine, inspect, text
from app.core.migrations import migrate_computer_fuel
from app.models.computers import Computer
from app.schemas.telemetry import PositionMessage
from app.websockets.computer import update_computer
from tests.auth_helpers import device_connect

POSE = dict(x=0, y=63, z=0, direction="north")


@pytest.mark.parametrize("fuel", [-1, 1.5, True, "100", "infinite", 1000000001])
def test_invalid_fuel_is_rejected(fuel):
    with pytest.raises(ValidationError):
        PositionMessage(**POSE, fuel=fuel)


def test_fuel_updates_persist_and_old_clients_remain_supported(client, session):
    with device_connect(client, 73) as socket:
        socket.send_json({"message": "register", "data": {**POSE, "fuel": 1200}})
        assert socket.receive_json()["data"]["fuel"] == 1200
        for fuel in (1100, "unlimited", 0):
            result = update_computer(73, {**POSE, "fuel": fuel})
            assert result["fuel"] == fuel
            session.expire_all()
            assert session.get(Computer, 73).fuel == fuel
            assert client.get("/api/v1/computers/73").json()["fuel"] == fuel
        assert update_computer(73, PositionMessage(**POSE).model_dump())["fuel"] is None


def test_additive_fuel_migration_is_idempotent_and_preserves_rows():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as c:
        c.execute(text("CREATE TABLE computer (id INTEGER PRIMARY KEY, label TEXT)"))
        c.execute(text("INSERT INTO computer VALUES (1,'Existing turtle')"))
    migrate_computer_fuel(engine)
    migrate_computer_fuel(engine)
    assert "fuel" in {
        column["name"] for column in inspect(engine).get_columns("computer")
    }
    with engine.connect() as c:
        assert tuple(c.execute(text("SELECT id,label,fuel FROM computer")).one()) == (
            1,
            "Existing turtle",
            None,
        )
