"""Tests for computer WebSocket database updates."""
import json
import time

from fastapi.testclient import TestClient
from sqlmodel import Session

from app.models.computers import Computer
from .conftest import create_test_computer


def test_computer_websocket_database_update_on_connect(client: TestClient, session: Session):
    """Test that computer online status is updated when connecting."""
    computer_id = 14
    
    # Pre-create computer as offline
    computer = create_test_computer(
        session,
        computer_id=computer_id,
        label="Test Computer",
        computer_type="computer",
        x=0, y=0, z=0,
        online=False
    )
    
    with client.websocket_connect(f"/computer/ws?id={computer_id}") as websocket:
        # Refresh from database
        session.refresh(computer)
        assert computer.online is True
        assert computer.last_online is not None


def test_computer_websocket_database_update_on_disconnect(client: TestClient, session: Session):
    """Test that computer online status is updated when disconnecting."""
    computer_id = 15
    
    # Pre-create computer
    computer = create_test_computer(
        session,
        computer_id=computer_id,
        label="Test Computer",
        computer_type="computer",
        x=0, y=0, z=0,
        online=False
    )
    
    with client.websocket_connect(f"/computer/ws?id={computer_id}") as websocket:
        session.refresh(computer)
        assert computer.online is True
    
    # After disconnect
    session.refresh(computer)
    assert computer.online is False


def test_new_computer_created_on_first_connect(client: TestClient, session: Session):
    """Test that when a new computer connects and registers, it is created in database."""
    computer_id = 50
    
    # Verify computer doesn't exist yet
    computer = session.get(Computer, computer_id)
    assert computer is None
    
    register_data = {
        "message": "register",
        "data": {
            "label": "New Computer",
            "type": "computer",
            "x": 150,
            "y": 70,
            "z": 250,
            "direction": "east"
        }
    }
    
    with client.websocket_connect(f"/computer/ws?id={computer_id}") as websocket:
        # Send register message
        websocket.send_text(json.dumps(register_data))
        
        # Give it a moment to process
        time.sleep(0.1)
        
        # Verify computer was created with correct data
        computer = session.get(Computer, computer_id)
        assert computer is not None
        assert computer.label == "New Computer"
        assert computer.type == "computer"
        assert computer.x == 150
        assert computer.y == 70
        assert computer.z == 250
        assert computer.direction == "east"
        # Note: online status for new computers is not set during registration
        # Only existing computers get marked online on connection

