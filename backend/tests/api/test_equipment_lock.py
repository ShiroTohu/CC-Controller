from concurrent.futures import ThreadPoolExecutor

from tests.auth_helpers import device_connect

POSE = {"x": 77, "y": 63, "z": 0, "direction": "north"}
URL = "/api/v1/computers/77/equipment-lock?world_id=1"
ITEM = "minecraft:diamond_pickaxe"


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
