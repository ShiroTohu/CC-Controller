from concurrent.futures import ThreadPoolExecutor

from tests.auth_helpers import device_connect

POSE = {"x": 77, "y": 63, "z": 0, "direction": "north"}
URL = "/api/v1/computers/77/equipment-lock?world_id=1"
ITEM = "minecraft:diamond_pickaxe"
EQUIP_URL = "/api/v1/computers/77/equipment-equip?world_id=1"


def test_equipment_lock_requires_the_current_item_and_an_acknowledgement(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        socket.send_json(
            {
                "message": "register",
                "data": {
                    **POSE,
                    "equipped": {"left": ITEM},
                    "equipment_locks": {"left": False, "right": False},
                },
            }
        )
        assert socket.receive_json()["data"]["equipment_locks"]["left"] is False
        assert (
            client.post(
                URL,
                json={"side": "left", "locked": True, "item": "minecraft:diamond_axe"},
            ).status_code
            == 409
        )
        for locked in (True, False):
            body = {"side": "left", "locked": locked, "item": ITEM}
            request = executor.submit(client.post, URL, json=body)
            command = socket.receive_json()
            assert command["message"] == "program_control"
            assert command["data"]["program"] == "equipment"
            assert {key: command["data"][key] for key in body} == body
            assert not request.done()
            socket.send_json(
                {
                    "message": "position",
                    "data": {
                        **POSE,
                        "equipment_locks": {"left": locked, "right": False},
                    },
                }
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
            response = request.result(timeout=3)
            assert response.status_code == 200, response.text
            assert response.json() == {"side": "left", "locked": locked}
            with client.websocket_connect("/client/ws?world_id=1") as viewer:
                turtle = viewer.receive_json()["data"]["computers"][0]
                assert turtle["equipment_locks"]["left"] is locked
                assert turtle["equipped"] == {"left": ITEM}


def test_equipping_checks_lock_state_and_uses_the_expected_inventory_slot(client):
    upgrade = "computercraft:speaker"
    command_body = {
        "side": "left",
        "slot": 3,
        "item": upgrade,
        "expected_equipped": ITEM,
    }
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        socket.send_json(
            {
                "message": "register",
                "data": {
                    **POSE,
                    "equipped": {"left": ITEM},
                    "equipment_equip": True,
                    "program_status": "idle",
                    "equipment_locks": {"left": False, "right": True},
                    "inventory": {"3": {"name": upgrade, "count": 1}},
                },
            }
        )
        assert socket.receive_json()["data"]["equipment_equip"] is True
        locked = client.post(
            EQUIP_URL, json={**command_body, "side": "right", "expected_equipped": None}
        )
        assert locked.status_code == 409 and "Unlock" in locked.text
        assert (
            client.post(EQUIP_URL, json={**command_body, "slot": 4}).status_code == 409
        )
        request = executor.submit(client.post, EQUIP_URL, json=command_body)
        control = socket.receive_json()
        assert control["message"] == "program_control"
        command = control["data"]
        assert command["program"] == "equipment" and command["action"] == "equip"
        assert {key: command[key] for key in command_body} == command_body
        assert not request.done()
        socket.send_json(
            {
                "message": "position",
                "data": {
                    **POSE,
                    "equipped": {"left": upgrade},
                    "inventory": {"3": {"name": ITEM, "count": 1}},
                },
            }
        )
        socket.send_json(
            {
                "message": "program_result",
                "data": {"request_id": command["request_id"], "status": "accepted"},
            }
        )
        assert request.result(timeout=3).json() == {"side": "left", "item": upgrade}
        with client.websocket_connect("/client/ws?world_id=1") as viewer:
            turtle = viewer.receive_json()["data"]["computers"][0]
            assert turtle["equipped"] == {"left": upgrade}
            assert turtle["inventory"]["3"]["name"] == ITEM
