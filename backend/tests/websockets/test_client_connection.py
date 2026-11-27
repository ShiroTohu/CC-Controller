"""Frontend sockets receive a fresh snapshot on every connection."""
def test_client_websocket_connect(client):
    with client.websocket_connect("/client/ws") as websocket:
        assert websocket.receive_json()["message"] == "snapshot"


def test_multiple_clients_connect(client):
    with client.websocket_connect("/client/ws") as first:
        with client.websocket_connect("/client/ws") as second:
            assert first.receive_json()["message"] == "snapshot"
            assert second.receive_json()["message"] == "snapshot"


def test_client_websocket_reconnect(client):
    for _ in range(2):
        with client.websocket_connect("/client/ws") as websocket:
            assert websocket.receive_json()["message"] == "snapshot"
