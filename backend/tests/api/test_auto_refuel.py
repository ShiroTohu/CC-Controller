from concurrent.futures import ThreadPoolExecutor

from tests.auth_helpers import device_connect


def test_auto_refuel_toggle_waits_for_device_and_preserves_false_in_telemetry(client):
    url = "/api/v1/computers/77/auto-refuel?world_id=1"
    pose = {"x": 77, "y": 63, "z": 0, "direction": "north"}
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        socket.send_json({"message": "register", "data": pose})
        assert "auto_refuel" not in socket.receive_json()["data"]
        assert client.post(url, json={"enabled": False}).status_code == 409
        assert client.post(url, json={"enabled": "false"}).status_code == 422

        socket.send_json({"message": "heartbeat", "data": {**pose, "auto_refuel": True}})
        assert socket.receive_json()["message"] == "heartbeat"
        request = executor.submit(client.post, url, json={"enabled": False})
        control = socket.receive_json()
        assert control["message"] == "program_control"
        assert control["data"]["program"] == "refuel" and control["data"]["enabled"] is False
        assert not request.done()
        socket.send_json({"message": "position", "data": {**pose, "auto_refuel": False}})
        socket.send_json({"message": "program_result", "data": {
            "request_id": control["data"]["request_id"], "status": "accepted",
        }})
        response = request.result(timeout=3)
        assert response.status_code == 200
        assert response.json() == {"enabled": False}
        with client.websocket_connect("/client/ws?world_id=1") as viewer:
            assert viewer.receive_json()["data"]["computers"][0]["auto_refuel"] is False
