"""Tests for computer schemas."""
import pytest
from datetime import datetime
from pydantic import ValidationError

from app.schemas.computer import (
    ComputerCreate,
    ComputerUpdate,
    ComputerResponse,
    CommandExecuteRequest,
    CommandExecuteResponse,
)


def test_computer_create_valid():
    """Test creating a valid ComputerCreate schema."""
    data = {
        "label": "Test Computer",
        "type": "turtle",
        "x": 100,
        "y": 64,
        "z": 200,
        "direction": "north"
    }
    computer = ComputerCreate(**data)
    
    assert computer.label == "Test Computer"
    assert computer.type == "turtle"
    assert computer.x == 100
    assert computer.y == 64
    assert computer.z == 200
    assert computer.direction == "north"


def test_computer_create_minimal():
    """Test creating a ComputerCreate with minimal required fields."""
    data = {"x": 0, "y": 0, "z": 0}
    computer = ComputerCreate(**data)
    
    assert computer.label == ""
    assert computer.type == "computer"
    assert computer.x == 0
    assert computer.y == 0
    assert computer.z == 0
    assert computer.direction is None


def test_computer_create_missing_required():
    """Test that missing required fields raise validation error."""
    with pytest.raises(ValidationError) as exc_info:
        ComputerCreate(label="Test")
    
    errors = exc_info.value.errors()
    missing_fields = {err["loc"][0] for err in errors}
    assert "x" in missing_fields
    assert "y" in missing_fields
    assert "z" in missing_fields


def test_computer_create_invalid_direction():
    """Test that invalid direction raises validation error."""
    data = {
        "x": 0,
        "y": 0,
        "z": 0,
        "direction": "invalid_direction"
    }
    with pytest.raises(ValidationError) as exc_info:
        ComputerCreate(**data)
    
    errors = exc_info.value.errors()
    assert any(err["loc"][0] == "direction" for err in errors)


def test_computer_create_valid_directions():
    """Test all valid directions."""
    valid_directions = ["north", "south", "east", "west", "up", "down"]
    
    for direction in valid_directions:
        data = {"x": 0, "y": 0, "z": 0, "direction": direction}
        computer = ComputerCreate(**data)
        assert computer.direction == direction


def test_computer_create_label_too_long():
    """Test that label exceeding max length raises validation error."""
    data = {
        "label": "x" * 101,  # Max is 100
        "x": 0,
        "y": 0,
        "z": 0
    }
    with pytest.raises(ValidationError) as exc_info:
        ComputerCreate(**data)
    
    errors = exc_info.value.errors()
    assert any(err["loc"][0] == "label" for err in errors)


def test_computer_update_all_optional():
    """Test that all fields are optional in ComputerUpdate."""
    # Should not raise any error
    computer_update = ComputerUpdate()
    
    assert computer_update.label is None
    assert computer_update.type is None
    assert computer_update.x is None
    assert computer_update.y is None
    assert computer_update.z is None
    assert computer_update.direction is None


def test_computer_update_partial():
    """Test updating only some fields."""
    data = {"label": "Updated Label", "x": 100}
    computer_update = ComputerUpdate(**data)
    
    assert computer_update.label == "Updated Label"
    assert computer_update.x == 100
    assert computer_update.y is None
    assert computer_update.z is None


def test_computer_update_invalid_direction():
    """Test that invalid direction in update raises validation error."""
    with pytest.raises(ValidationError) as exc_info:
        ComputerUpdate(direction="invalid")
    
    errors = exc_info.value.errors()
    assert any(err["loc"][0] == "direction" for err in errors)


def test_computer_response():
    """Test ComputerResponse schema."""
    data = {
        "id": 1,
        "label": "Test",
        "type": "computer",
        "x": 0,
        "y": 0,
        "z": 0,
        "direction": "north",
        "online": True,
        "last_online": datetime.now()
    }
    response = ComputerResponse(**data)
    
    assert response.id == 1
    assert response.label == "Test"
    assert response.online is True
    assert isinstance(response.last_online, datetime)


def test_command_execute_request_valid():
    """Test valid command execution request."""
    request = CommandExecuteRequest(command="print('Hello')")
    assert request.command == "print('Hello')"


def test_command_execute_request_empty():
    """Test that empty command raises validation error."""
    with pytest.raises(ValidationError) as exc_info:
        CommandExecuteRequest(command="")
    
    errors = exc_info.value.errors()
    assert any(err["loc"][0] == "command" for err in errors)


def test_command_execute_request_missing():
    """Test that missing command raises validation error."""
    with pytest.raises(ValidationError):
        CommandExecuteRequest()


def test_command_execute_response():
    """Test command execution response."""
    response = CommandExecuteResponse(
        status="success",
        computer_id=1,
        command="print('test')"
    )
    
    assert response.status == "success"
    assert response.computer_id == 1
    assert response.command == "print('test')"


def test_computer_create_type_field():
    """Test different computer types."""
    types = ["computer", "turtle", "pocket"]
    
    for comp_type in types:
        data = {"x": 0, "y": 0, "z": 0, "type": comp_type}
        computer = ComputerCreate(**data)
        assert computer.type == comp_type

