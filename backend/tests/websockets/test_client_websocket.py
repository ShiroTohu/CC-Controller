"""Tests for client WebSocket endpoint."""
from fastapi.testclient import TestClient


def test_client_websocket_connect(client: TestClient):
    """Test that a client can connect via WebSocket."""
    with client.websocket_connect("/client/ws") as websocket:
        # Connection should be established without errors
        pass


def test_client_websocket_echo(client: TestClient):
    """Test that client receives echoed messages."""
    with client.websocket_connect("/client/ws") as websocket:
        test_message = "Hello, server!"
        websocket.send_text(test_message)
        
        response = websocket.receive_text()
        assert response == f"Message received: {test_message}"


def test_client_websocket_multiple_messages(client: TestClient):
    """Test sending multiple messages in a single connection."""
    with client.websocket_connect("/client/ws") as websocket:
        messages = ["Message 1", "Message 2", "Message 3"]
        
        for msg in messages:
            websocket.send_text(msg)
            response = websocket.receive_text()
            assert response == f"Message received: {msg}"


def test_client_websocket_disconnect(client: TestClient):
    """Test that client can disconnect gracefully."""
    with client.websocket_connect("/client/ws") as websocket:
        websocket.send_text("Test message")
        websocket.receive_text()
    
    # After context manager exits, connection should be closed


def test_client_websocket_empty_message(client: TestClient):
    """Test sending an empty message."""
    with client.websocket_connect("/client/ws") as websocket:
        websocket.send_text("")
        response = websocket.receive_text()
        assert response == "Message received: "


def test_client_websocket_long_message(client: TestClient):
    """Test sending a long message."""
    with client.websocket_connect("/client/ws") as websocket:
        long_message = "A" * 10000
        websocket.send_text(long_message)
        response = websocket.receive_text()
        assert response == f"Message received: {long_message}"


def test_client_websocket_special_characters(client: TestClient):
    """Test sending messages with special characters."""
    with client.websocket_connect("/client/ws") as websocket:
        special_chars = "!@#$%^&*()_+-={}[]|\\:;\"'<>,.?/~`"
        websocket.send_text(special_chars)
        response = websocket.receive_text()
        assert response == f"Message received: {special_chars}"


def test_client_websocket_unicode(client: TestClient):
    """Test sending messages with unicode characters."""
    with client.websocket_connect("/client/ws") as websocket:
        unicode_message = "Hello 世界 🌍 Здравствуй"
        websocket.send_text(unicode_message)
        response = websocket.receive_text()
        assert response == f"Message received: {unicode_message}"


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

