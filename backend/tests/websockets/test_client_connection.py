"""Tests for client WebSocket connection and disconnection."""
from fastapi.testclient import TestClient


def test_client_websocket_connect(client: TestClient):
    """Test that a client can connect via WebSocket."""
    with client.websocket_connect("/client/ws") as websocket:
        # Connection should be established without errors
        pass


def test_client_websocket_disconnect(client: TestClient):
    """Test that client can disconnect gracefully."""
    with client.websocket_connect("/client/ws") as websocket:
        websocket.send_text("Test message")
        websocket.receive_text()
    
    # After context manager exits, connection should be closed


def test_multiple_clients_connect(client: TestClient):
    """Test that multiple clients can connect simultaneously."""
    websockets = []
    
    try:
        # Connect 3 clients
        for i in range(3):
            ws = client.websocket_connect("/client/ws")
            ws.__enter__()
            websockets.append(ws)
        
        # All should be able to communicate
        for i, ws in enumerate(websockets):
            msg = f"Message from client {i}"
            ws.send_text(msg)
            response = ws.receive_text()
            assert response == f"Message received: {msg}"
    
    finally:
        # Clean up
        for ws in websockets:
            ws.__exit__(None, None, None)


def test_client_websocket_reconnect(client: TestClient):
    """Test that a client can reconnect after disconnecting."""
    # First connection
    with client.websocket_connect("/client/ws") as websocket:
        websocket.send_text("First connection")
        response = websocket.receive_text()
        assert "First connection" in response
    
    # Second connection
    with client.websocket_connect("/client/ws") as websocket:
        websocket.send_text("Second connection")
        response = websocket.receive_text()
        assert "Second connection" in response

