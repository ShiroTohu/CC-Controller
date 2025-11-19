"""Tests for computer WebSocket connection and disconnection."""
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.websockets.manager import computer_manager


def test_computer_websocket_connect(client: TestClient, session: Session):
    """Test that a computer can connect via WebSocket."""
    computer_id = 1
    
    with client.websocket_connect(f"/computer/ws?id={computer_id}") as websocket:
        # Verify connection is established
        assert computer_manager.is_connected(computer_id)
        assert computer_manager.get_connection_count() == 1
        assert computer_id in computer_manager.get_active_ids()


def test_computer_websocket_disconnect(client: TestClient, session: Session):
    """Test that a computer properly disconnects from WebSocket."""
    computer_id = 2
    
    with client.websocket_connect(f"/computer/ws?id={computer_id}") as websocket:
        assert computer_manager.is_connected(computer_id)
    
    # After context manager exits, connection should be cleaned up
    assert not computer_manager.is_connected(computer_id)
    assert computer_manager.get_connection_count() == 0


def test_multiple_computers_connect(client: TestClient, session: Session):
    """Test that multiple computers can connect simultaneously."""
    computer_ids = [20, 21, 22]
    websockets = []
    
    try:
        for computer_id in computer_ids:
            ws = client.websocket_connect(f"/computer/ws?id={computer_id}")
            ws.__enter__()
            websockets.append(ws)
        
        # All should be connected
        assert computer_manager.get_connection_count() == 3
        for computer_id in computer_ids:
            assert computer_manager.is_connected(computer_id)
        
        active_ids = computer_manager.get_active_ids()
        for computer_id in computer_ids:
            assert computer_id in active_ids
    
    finally:
        # Clean up
        for ws in websockets:
            ws.__exit__(None, None, None)


def test_computer_reconnect_with_same_id(client: TestClient, session: Session):
    """Test that a computer can reconnect with the same ID."""
    computer_id = 30
    
    # First connection
    with client.websocket_connect(f"/computer/ws?id={computer_id}") as websocket:
        assert computer_manager.is_connected(computer_id)
    
    assert not computer_manager.is_connected(computer_id)
    
    # Second connection with same ID
    with client.websocket_connect(f"/computer/ws?id={computer_id}") as websocket:
        assert computer_manager.is_connected(computer_id)
        assert computer_manager.get_connection_count() == 1


def test_computer_websocket_connect_without_id(client: TestClient):
    """Test that connecting without computer ID closes the connection gracefully."""
    # Missing required 'id' query parameter - should accept then close
    with client.websocket_connect("/computer/ws") as websocket:
        # Connection should be accepted but immediately closed
        # The context manager will handle the closure
        pass

