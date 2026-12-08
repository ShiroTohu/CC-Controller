"""Tests for computer API endpoints."""
from fastapi.testclient import TestClient
from sqlmodel import Session

from tests.auth_helpers import Computer, Block, device_connect


def test_explorer_turtle_name_survives_device_reconnect(client):
    registration = {
        "message": "register",
        "data": {"label": "Physical label", "type": "turtle", "x": 3, "y": 63, "z": 2,
                 "direction": "north", "terminal_control": 1, "terminal_ready": True},
    }
    with device_connect(client, 77) as socket:
        socket.send_json(registration)
        assert socket.receive_json()["data"]["label"] == "Physical label"
        response = client.put("/api/v1/computers/77", json={"label": "Explorer label"})
        assert response.status_code == 200, response.text
    with device_connect(client, 77) as socket:
        socket.send_json(registration)
        assert socket.receive_json()["data"]["label"] == "Explorer label"
    assert client.get("/api/v1/computers/77").json()["label"] == "Explorer label"


def test_create_computer(client: TestClient, session: Session):
    """Test creating a new computer."""
    computer_data = {
        "label": "Test Computer",
        "type": "computer",
        "x": 100,
        "y": 64,
        "z": 200,
        "direction": "north"
    }
    response = client.post("/api/v1/computers/", json=computer_data)
    assert response.status_code == 201
    
    data = response.json()
    assert data["label"] == computer_data["label"]
    assert data["type"] == computer_data["type"]
    assert data["x"] == computer_data["x"]
    assert data["y"] == computer_data["y"]
    assert data["z"] == computer_data["z"]
    assert data["direction"] == computer_data["direction"]
    assert "id" in data
    assert "online" in data
    assert "last_online" in data


def test_create_computer_minimal(client: TestClient):
    """Test creating a computer with minimal required fields."""
    computer_data = {
        "x": 0,
        "y": 0,
        "z": 0,
    }
    response = client.post("/api/v1/computers/", json=computer_data)
    assert response.status_code == 201
    
    data = response.json()
    assert data["label"] == ""
    assert data["type"] == "computer"
    assert data["x"] == 0
    assert data["y"] == 0
    assert data["z"] == 0


def test_create_computer_invalid_direction(client: TestClient):
    """Test creating a computer with an invalid direction."""
    computer_data = {
        "label": "Test Computer",
        "type": "computer",
        "x": 100,
        "y": 64,
        "z": 200,
        "direction": "invalid_direction"
    }
    response = client.post("/api/v1/computers/", json=computer_data)
    assert response.status_code == 422  # Validation error


def test_get_all_computers(client: TestClient, session: Session):
    """Test getting all computers."""
    # Create some test computers
    computer1 = Computer(label="Computer 1", type="computer", x=1, y=1, z=1)
    computer2 = Computer(label="Computer 2", type="turtle", x=2, y=2, z=2)
    session.add(computer1)
    session.add(computer2)
    session.commit()
    
    response = client.get("/api/v1/computers/")
    assert response.status_code == 200
    
    data = response.json()
    assert len(data) >= 2
    assert any(c["label"] == "Computer 1" for c in data)
    assert any(c["label"] == "Computer 2" for c in data)


def test_get_computer_by_id(client: TestClient, session: Session):
    """Test getting a specific computer by ID."""
    computer = Computer(label="Test Computer", type="computer", x=100, y=64, z=200)
    session.add(computer)
    session.commit()
    session.refresh(computer)
    
    response = client.get(f"/api/v1/computers/{computer.id}")
    assert response.status_code == 200
    
    data = response.json()
    assert data["id"] == computer.id
    assert data["label"] == "Test Computer"
    assert data["x"] == 100
    assert data["y"] == 64
    assert data["z"] == 200


def test_get_computer_not_found(client: TestClient):
    """Test getting a non-existent computer returns 404."""
    response = client.get("/api/v1/computers/99999")
    assert response.status_code == 404
    assert "not found" in response.json()["error"]["message"].lower()


def test_update_computer(client: TestClient, session: Session):
    """Test updating a computer."""
    computer = Computer(label="Old Label", type="computer", x=1, y=1, z=1)
    session.add(computer)
    session.commit()
    session.refresh(computer)
    
    update_data = {
        "label": "New Label",
        "x": 10,
        "y": 10,
        "z": 10,
        "direction": "south"
    }
    response = client.put(f"/api/v1/computers/{computer.id}", json=update_data)
    assert response.status_code == 200
    
    data = response.json()
    assert data["id"] == computer.id
    assert data["label"] == "New Label"
    assert data["x"] == 10
    assert data["y"] == 10
    assert data["z"] == 10
    assert data["direction"] == "south"


def test_update_computer_partial(client: TestClient, session: Session):
    """Test partially updating a computer (only some fields)."""
    computer = Computer(label="Original", type="computer", x=1, y=1, z=1)
    session.add(computer)
    session.commit()
    session.refresh(computer)
    
    update_data = {"label": "Updated Label"}
    response = client.put(f"/api/v1/computers/{computer.id}", json=update_data)
    assert response.status_code == 200
    
    data = response.json()
    assert data["label"] == "Updated Label"
    assert data["x"] == 1  # Should remain unchanged
    assert data["y"] == 1
    assert data["z"] == 1


def test_delete_computer(client: TestClient, session: Session):
    """Test deleting a computer."""
    computer = Computer(label="To Delete", type="computer", x=1, y=1, z=1)
    session.add(computer)
    session.commit()
    session.refresh(computer)
    computer_id = computer.id
    
    response = client.delete(f"/api/v1/computers/{computer_id}")
    assert response.status_code == 204
    
    # Verify it's deleted
    response = client.get(f"/api/v1/computers/{computer_id}")
    assert response.status_code == 404


def test_get_active_computers(client: TestClient, session: Session):
    """Test getting only active/online computers."""
    computer1 = Computer(label="Online", type="computer", x=1, y=1, z=1, online=True)
    computer2 = Computer(label="Offline", type="computer", x=2, y=2, z=2, online=False)
    session.add(computer1)
    session.add(computer2)
    session.commit()
    
    response = client.get("/api/v1/computers/active/")
    assert response.status_code == 200
    
    data = response.json()
    # Only online computers should be returned
    assert all(c["online"] for c in data)
    labels = [c["label"] for c in data]
    assert "Online" in labels
    assert "Offline" not in labels


def test_get_connection_stats(client: TestClient, session: Session):
    """Test getting connection statistics."""
    computer1 = Computer(label="Online", type="computer", x=1, y=1, z=1, online=True)
    computer2 = Computer(label="Offline", type="computer", x=2, y=2, z=2, online=False)
    session.add(computer1)
    session.add(computer2)
    session.commit()
    
    response = client.get("/api/v1/computers/stats/")
    assert response.status_code == 200
    
    data = response.json()
    assert "total" in data
    assert "online" in data
    assert "offline" in data
    assert data["total"] >= 2
    assert data["online"] >= 1
    assert data["offline"] >= 1


def test_execute_command(client: TestClient, session: Session):
    """Test executing a command on a computer."""
    computer = Computer(label="Test", type="computer", x=1, y=1, z=1, online=True)
    session.add(computer)
    session.commit()
    session.refresh(computer)
    
    command_data = {"command": "print('Hello World')"}
    response = client.post(f"/api/v1/computers/{computer.id}/execute", json=command_data)
    
    # The actual response depends on websocket availability
    # We should at least check it doesn't crash
    assert response.status_code == 501  # Structured turtle client does not execute arbitrary Lua.


def test_execute_command_empty(client: TestClient, session: Session):
    """Test executing an empty command returns validation error."""
    computer = Computer(label="Test", type="computer", x=1, y=1, z=1, online=True)
    session.add(computer)
    session.commit()
    session.refresh(computer)
    
    command_data = {"command": ""}
    response = client.post(f"/api/v1/computers/{computer.id}/execute", json=command_data)
    assert response.status_code == 422  # Validation error


def test_create_computer_duplicate_coordinates(client: TestClient, session: Session):
    """Test that creating two computers at the same coordinates fails."""
    # Create first computer
    computer1 = Computer(label="Computer 1", type="computer", x=100, y=64, z=200)
    session.add(computer1)
    session.commit()
    
    # Try to create second computer at same coordinates
    computer_data = {
        "label": "Computer 2",
        "type": "turtle",
        "x": 100,
        "y": 64,
        "z": 200,
        "direction": "north"
    }
    response = client.post("/api/v1/computers/", json=computer_data)
    assert response.status_code == 409  # Conflict
    assert "already exists" in response.json()["error"]["message"].lower()
    assert "(100, 64, 200)" in response.json()["error"]["message"]


def test_update_computer_to_duplicate_coordinates(client: TestClient, session: Session):
    """Test that updating a computer to occupied coordinates fails."""
    # Create two computers at different locations
    computer1 = Computer(label="Computer 1", type="computer", x=10, y=10, z=10)
    computer2 = Computer(label="Computer 2", type="computer", x=20, y=20, z=20)
    session.add(computer1)
    session.add(computer2)
    session.commit()
    session.refresh(computer1)
    session.refresh(computer2)
    
    # Try to move computer2 to computer1's coordinates
    update_data = {"x": 10, "y": 10, "z": 10}
    response = client.put(f"/api/v1/computers/{computer2.id}", json=update_data)
    assert response.status_code == 409  # Conflict
    assert "already exists" in response.json()["error"]["message"].lower()
    assert "(10, 10, 10)" in response.json()["error"]["message"]


def test_update_computer_same_coordinates_allowed(client: TestClient, session: Session):
    """Test that updating a computer without changing coordinates is allowed."""
    # Create a computer
    computer = Computer(label="Original Label", type="computer", x=5, y=5, z=5)
    session.add(computer)
    session.commit()
    session.refresh(computer)
    
    # Update label but keep same coordinates
    update_data = {"label": "New Label", "x": 5, "y": 5, "z": 5}
    response = client.put(f"/api/v1/computers/{computer.id}", json=update_data)
    assert response.status_code == 200
    assert response.json()["label"] == "New Label"
    assert response.json()["x"] == 5
    assert response.json()["y"] == 5
    assert response.json()["z"] == 5


def test_create_computer_where_block_exists(client: TestClient, session: Session):
    """Test that creating a computer where a block exists fails."""
    # Create a block first
    block = Block(name="minecraft:stone", x=75, y=64, z=75)
    session.add(block)
    session.commit()
    
    # Try to create a computer at the same coordinates
    computer_data = {
        "label": "Test Computer",
        "type": "computer",
        "x": 75,
        "y": 64,
        "z": 75,
        "direction": "north"
    }
    response = client.post("/api/v1/computers/", json=computer_data)
    assert response.status_code == 409  # Conflict
    assert "already exists" in response.json()["error"]["message"].lower()
    assert "block" in response.json()["error"]["message"].lower()
    assert "(75, 64, 75)" in response.json()["error"]["message"]


def test_update_computer_to_block_coordinates(client: TestClient, session: Session):
    """Test that updating a computer to block coordinates fails."""
    # Create a block
    block = Block(name="minecraft:stone", x=100, y=64, z=100)
    session.add(block)
    session.commit()
    
    # Create a computer at a different location
    computer = Computer(label="Test Computer", type="computer", x=50, y=64, z=50)
    session.add(computer)
    session.commit()
    session.refresh(computer)
    
    # Try to move computer to block's coordinates
    update_data = {"x": 100, "y": 64, "z": 100}
    response = client.put(f"/api/v1/computers/{computer.id}", json=update_data)
    assert response.status_code == 409  # Conflict
    assert "already exists" in response.json()["error"]["message"].lower()
    assert "block" in response.json()["error"]["message"].lower()
    assert "(100, 64, 100)" in response.json()["error"]["message"]
