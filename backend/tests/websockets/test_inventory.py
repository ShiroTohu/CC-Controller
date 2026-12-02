import pytest
from pydantic import ValidationError

from app.schemas.telemetry import TurtleTelemetry
from tests.auth_helpers import device_connect

POSE = dict(x=0, y=63, z=0, direction="north")
ITEM = {"name": "minecraft:coal", "count": 32}
EQUIPPED = {
    "left": "minecraft:diamond_pickaxe",
    "right": "advancedperipherals:geo_scanner",
}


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


@pytest.mark.parametrize(
    "equipped", [{"top": "minecraft:diamond_pickaxe"}, {"left": "pickaxe"}]
)
def test_equipment_rejects_invalid_sides_and_item_names(equipped):
    with pytest.raises(ValidationError):
        TurtleTelemetry(**POSE, equipped=equipped)


def test_turtle_items_reach_world_stream_and_are_cleared_on_disconnect(client):
    with client.websocket_connect("/client/ws") as stream:
        assert stream.receive_json()["message"] == "snapshot"
        with device_connect(client, 73) as turtle:
            registered = {"16": ITEM}
            turtle.send_json(
                {
                    "message": "register",
                    "data": {**POSE, "inventory": registered, "equipped": EQUIPPED},
                }
            )
            for message in (turtle.receive_json(), stream.receive_json()):
                assert message["data"]["inventory"] == registered
                assert message["data"]["equipped"] == EQUIPPED

            with client.websocket_connect("/client/ws") as second_viewer:
                snapshot = second_viewer.receive_json()
                device = snapshot["data"]["computers"][0]
                assert device["inventory"] == registered
                assert device["equipped"] == EQUIPPED

            turtle.send_json({"message": "position", "data": {**POSE, "x": 1}})
            device = stream.receive_json()["data"]
            assert device["inventory"] == registered
            assert device["equipped"] == EQUIPPED

            turtle.send_json(
                {"message": "heartbeat", "data": {**POSE, "inventory": {}}}
            )
            assert turtle.receive_json()["message"] == "heartbeat"
            device = stream.receive_json()["data"]
            assert device["inventory"] == {}
            assert device["equipped"] == EQUIPPED

            turtle.send_json({"message": "heartbeat", "data": {**POSE, "equipped": {}}})
            assert turtle.receive_json()["message"] == "heartbeat"
            device = stream.receive_json()["data"]
            assert device["inventory"] == {}
            assert device["equipped"] == {}

        offline = stream.receive_json()["data"]
        assert not offline["online"]
        assert "inventory" not in offline
        assert "equipped" not in offline

        with device_connect(client, 73) as old_turtle:
            old_turtle.send_json({"message": "register", "data": POSE})
            device = old_turtle.receive_json()["data"]
            assert "inventory" not in device
            assert "equipped" not in device
