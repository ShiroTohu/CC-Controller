import pytest
from pydantic import ValidationError

from app.schemas.telemetry import TurtleTelemetry
from tests.auth_helpers import device_connect

POSE = dict(x=0, y=63, z=0, direction="north")
ITEM = {"name": "minecraft:coal", "count": 32}


@pytest.mark.parametrize(
    "inventory",
    [
        {"0": ITEM},
        {"17": ITEM},
        {"1": {"name": "coal", "count": 1}},
        {"1": {**ITEM, "count": 0}},
        {"1": {**ITEM, "count": True}},
    ],
)
def test_inventory_rejects_invalid_slots_and_items(inventory):
    with pytest.raises(ValidationError):
        TurtleTelemetry(**POSE, inventory=inventory)


def test_inventory_reaches_world_stream_and_is_cleared_on_disconnect(client):
    with client.websocket_connect("/client/ws") as stream:
        assert stream.receive_json()["message"] == "snapshot"
        with device_connect(client, 73) as turtle:
            registered = {"16": ITEM}
            turtle.send_json(
                {"message": "register", "data": {**POSE, "inventory": registered}}
            )
            assert turtle.receive_json()["data"]["inventory"] == registered
            assert stream.receive_json()["data"]["inventory"] == registered

            with client.websocket_connect("/client/ws") as second_viewer:
                snapshot = second_viewer.receive_json()
                assert snapshot["data"]["computers"][0]["inventory"] == registered

            turtle.send_json({"message": "position", "data": {**POSE, "x": 1}})
            assert stream.receive_json()["data"]["inventory"] == registered

            turtle.send_json(
                {"message": "heartbeat", "data": {**POSE, "inventory": {}}}
            )
            assert turtle.receive_json()["message"] == "heartbeat"
            assert stream.receive_json()["data"]["inventory"] == {}

        offline = stream.receive_json()["data"]
        assert not offline["online"]
        assert "inventory" not in offline

        with device_connect(client, 73) as old_turtle:
            old_turtle.send_json({"message": "register", "data": POSE})
            assert "inventory" not in old_turtle.receive_json()["data"]
