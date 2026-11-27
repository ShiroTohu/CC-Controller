"""Shared fixtures and helpers for WebSocket tests."""
import json
from typing import Any, Dict
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import WebSocket
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.models.computers import Computer
from app.websockets.manager import computer_manager


@pytest.fixture
def manager():
    """Create a fresh manager instance for each test."""
    from app.websockets.manager import ComputerConnectionManager
    return ComputerConnectionManager()


@pytest.fixture
def mock_websocket():
    """Create a mock WebSocket."""
    ws = Mock(spec=WebSocket)
    ws.accept = AsyncMock()
    ws.send_text = AsyncMock()
    return ws


@pytest.fixture
def multiple_mock_websockets():
    """Create multiple mock WebSockets."""
    websockets = []
    for _ in range(3):
        ws = Mock(spec=WebSocket)
        ws.accept = AsyncMock()
        ws.send_text = AsyncMock()
        websockets.append(ws)
    return websockets


def create_test_computer(
    session: Session,
    computer_id: int,
    label: str = "Test Computer",
    computer_type: str = "computer",
    x: int = 0,
    y: int = 0,
    z: int = 0,
    online: bool = False,
    direction: str | None = None,
) -> Computer:
    """Helper function to create a test computer in the database.
    
    Args:
        session: Database session
        computer_id: Computer ID
        label: Computer label
        computer_type: Computer type (computer, turtle, etc.)
        x: X coordinate
        y: Y coordinate
        z: Z coordinate
        online: Online status
        direction: Direction (optional)
    
    Returns:
        Created Computer instance
    """
    computer = Computer(
        org_id=1, owner_id=1, world_id=1,
        id=computer_id,
        label=label,
        type=computer_type,
        x=x,
        y=y,
        z=z,
        online=online,
        direction=direction,
    )
    session.add(computer)
    session.commit()
    return computer


def send_json_message(websocket, message_type: str, data: Dict[str, Any]):
    """Helper function to send a JSON message through WebSocket.
    
    Args:
        websocket: WebSocket connection
        message_type: Message type (register, block, command, etc.)
        data: Message data dictionary
    """
    message = {
        "message": message_type,
        "data": data
    }
    websocket.send_text(json.dumps(message))


def create_register_data(
    label: str = "Test Computer",
    computer_type: str = "computer",
    x: int = 0,
    y: int = 0,
    z: int = 0,
    direction: str = "north"
) -> Dict[str, Any]:
    """Helper function to create register message data.
    
    Args:
        label: Computer label
        computer_type: Computer type
        x: X coordinate
        y: Y coordinate
        z: Z coordinate
        direction: Direction
    
    Returns:
        Dictionary with register data
    """
    return {
        "label": label,
        "type": computer_type,
        "x": x,
        "y": y,
        "z": z,
        "direction": direction
    }


def create_block_data(
    x: int,
    y: int,
    z: int,
    block_type: str = "minecraft:stone"
) -> Dict[str, Any]:
    """Helper function to create block message data.
    
    Args:
        x: X coordinate
        y: Y coordinate
        z: Z coordinate
        block_type: Block type
    
    Returns:
        Dictionary with block data
    """
    return {
        "x": x,
        "y": y,
        "z": z,
        "type": block_type
    }


def create_command_data(
    command: str,
    result: str
) -> Dict[str, Any]:
    """Helper function to create command message data.
    
    Args:
        command: Command string
        result: Command result
    
    Returns:
        Dictionary with command data
    """
    return {
        "command": command,
        "result": result
    }
