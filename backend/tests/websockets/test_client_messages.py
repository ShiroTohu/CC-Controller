"""Tests for client WebSocket message handling."""
from fastapi.testclient import TestClient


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

