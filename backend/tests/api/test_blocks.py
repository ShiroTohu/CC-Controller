"""Tests for block API endpoints."""
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.models.blocks import Block
from app.models.computers import Computer


def test_create_block(client: TestClient):
    """Test creating a new block."""
    block_data = {
        "name": "minecraft:stone",
        "x": 100,
        "y": 64,
        "z": 200,
        "direction": "north"
    }
    response = client.post("/api/v1/blocks/", json=block_data)
    assert response.status_code == 201
    
    data = response.json()
    assert data["name"] == "minecraft:stone"
    assert data["x"] == 100
    assert data["y"] == 64
    assert data["z"] == 200
    assert data["direction"] == "north"


def test_create_block_minimal(client: TestClient):
    """Test creating a block with minimal required fields."""
    block_data = {
        "name": "minecraft:dirt",
        "x": 0,
        "y": 0,
        "z": 0
    }
    response = client.post("/api/v1/blocks/", json=block_data)
    assert response.status_code == 201
    
    data = response.json()
    assert data["name"] == "minecraft:dirt"
    assert data["x"] == 0
    assert data["y"] == 0
    assert data["z"] == 0
    assert data["direction"] is None


def test_create_block_empty_name(client: TestClient):
    """Test creating a block with empty name returns validation error."""
    block_data = {
        "name": "",
        "x": 0,
        "y": 0,
        "z": 0
    }
    response = client.post("/api/v1/blocks/", json=block_data)
    assert response.status_code == 422  # Validation error


def test_create_block_whitespace_name(client: TestClient):
    """Test creating a block with whitespace-only name returns validation error."""
    block_data = {
        "name": "   ",
        "x": 0,
        "y": 0,
        "z": 0
    }
    response = client.post("/api/v1/blocks/", json=block_data)
    assert response.status_code == 422  # Validation error


def test_create_block_invalid_direction(client: TestClient):
    """Test creating a block with invalid direction."""
    block_data = {
        "name": "minecraft:stone",
        "x": 0,
        "y": 0,
        "z": 0,
        "direction": "invalid"
    }
    response = client.post("/api/v1/blocks/", json=block_data)
    assert response.status_code == 422  # Validation error


def test_create_block_invalid_coordinates(client: TestClient):
    """Test creating a block with invalid coordinates."""
    # Y coordinate out of range
    block_data = {
        "name": "minecraft:stone",
        "x": 0,
        "y": 500,  # Max is 320
        "z": 0
    }
    response = client.post("/api/v1/blocks/", json=block_data)
    assert response.status_code == 422  # Validation error
    
    # Y coordinate too low
    block_data["y"] = -100  # Min is -64
    response = client.post("/api/v1/blocks/", json=block_data)
    assert response.status_code == 422


def test_get_all_blocks(client: TestClient, session: Session):
    """Test getting all blocks."""
    # Create some test blocks
    block1 = Block(name="minecraft:stone", x=1, y=1, z=1)
    block2 = Block(name="minecraft:dirt", x=2, y=2, z=2)
    block3 = Block(name="minecraft:grass_block", x=3, y=3, z=3)
    session.add(block1)
    session.add(block2)
    session.add(block3)
    session.commit()
    
    response = client.get("/api/v1/blocks/")
    assert response.status_code == 200
    
    data = response.json()
    assert len(data) >= 3
    names = [b["name"] for b in data]
    assert "minecraft:stone" in names
    assert "minecraft:dirt" in names
    assert "minecraft:grass_block" in names


def test_get_block_by_position(client: TestClient, session: Session):
    """Test getting a specific block by coordinates."""
    block = Block(name="minecraft:diamond_block", x=100, y=64, z=200, direction="east")
    session.add(block)
    session.commit()
    
    response = client.get("/api/v1/blocks/100/64/200")
    assert response.status_code == 200
    
    data = response.json()
    assert data["name"] == "minecraft:diamond_block"
    assert data["x"] == 100
    assert data["y"] == 64
    assert data["z"] == 200
    assert data["direction"] == "east"


def test_get_block_not_found(client: TestClient):
    """Test getting a non-existent block returns 404."""
    response = client.get("/api/v1/blocks/99999/99999/99999")
    assert response.status_code == 404
    assert "not found" in response.json()["error"]["message"].lower()


def test_update_block(client: TestClient, session: Session):
    """Test updating a block."""
    block = Block(name="minecraft:stone", x=10, y=10, z=10)
    session.add(block)
    session.commit()
    
    update_data = {
        "name": "minecraft:cobblestone",
        "direction": "west"
    }
    response = client.put("/api/v1/blocks/10/10/10", json=update_data)
    assert response.status_code == 200
    
    data = response.json()
    assert data["name"] == "minecraft:cobblestone"
    assert data["direction"] == "west"
    assert data["x"] == 10
    assert data["y"] == 10
    assert data["z"] == 10


def test_update_block_partial(client: TestClient, session: Session):
    """Test partially updating a block (only some fields)."""
    block = Block(name="minecraft:stone", x=5, y=5, z=5, direction="north")
    session.add(block)
    session.commit()
    
    update_data = {"name": "minecraft:granite"}
    response = client.put("/api/v1/blocks/5/5/5", json=update_data)
    assert response.status_code == 200
    
    data = response.json()
    assert data["name"] == "minecraft:granite"
    assert data["direction"] == "north"  # Should remain unchanged


def test_update_block_empty_name(client: TestClient, session: Session):
    """Test updating a block with empty name returns validation error."""
    block = Block(name="minecraft:stone", x=1, y=1, z=1)
    session.add(block)
    session.commit()
    
    update_data = {"name": ""}
    response = client.put("/api/v1/blocks/1/1/1", json=update_data)
    assert response.status_code == 422  # Validation error


def test_delete_block(client: TestClient, session: Session):
    """Test deleting a block."""
    block = Block(name="minecraft:to_delete", x=20, y=20, z=20)
    session.add(block)
    session.commit()
    
    response = client.delete("/api/v1/blocks/20/20/20")
    assert response.status_code == 204
    
    # Verify it's deleted
    response = client.get("/api/v1/blocks/20/20/20")
    assert response.status_code == 404


def test_get_blocks_in_area(client: TestClient, session: Session):
    """Test getting all blocks within a 3D rectangular area."""
    # Create blocks in a specific area
    blocks = [
        Block(name="minecraft:stone", x=0, y=0, z=0),
        Block(name="minecraft:dirt", x=1, y=0, z=0),
        Block(name="minecraft:grass", x=2, y=0, z=0),
        Block(name="minecraft:sand", x=0, y=1, z=0),
        Block(name="minecraft:gravel", x=1, y=1, z=0),
        # Outside the area
        Block(name="minecraft:diamond", x=10, y=10, z=10),
    ]
    for block in blocks:
        session.add(block)
    session.commit()
    
    # Query area from (0,0,0) to (2,1,0)
    response = client.get("/api/v1/blocks/area/?x1=0&y1=0&z1=0&x2=2&y2=1&z2=0")
    assert response.status_code == 200
    
    data = response.json()
    assert len(data) == 5  # Should get 5 blocks in the area
    names = [b["name"] for b in data]
    assert "minecraft:stone" in names
    assert "minecraft:dirt" in names
    assert "minecraft:grass" in names
    assert "minecraft:sand" in names
    assert "minecraft:gravel" in names
    assert "minecraft:diamond" not in names  # Outside area


def test_get_blocks_in_area_reversed_coordinates(client: TestClient, session: Session):
    """Test getting blocks when coordinates are in reverse order."""
    blocks = [
        Block(name="minecraft:stone", x=0, y=0, z=0),
        Block(name="minecraft:dirt", x=1, y=1, z=1),
    ]
    for block in blocks:
        session.add(block)
    session.commit()
    
    # Query with reversed coordinates (should still work)
    response = client.get("/api/v1/blocks/area/?x1=1&y1=1&z1=1&x2=0&y2=0&z2=0")
    assert response.status_code == 200
    
    data = response.json()
    assert len(data) == 2


def test_get_blocks_in_area_empty(client: TestClient, session: Session):
    """Test getting blocks in an area with no blocks."""
    response = client.get("/api/v1/blocks/area/?x1=1000&y1=100&z1=1000&x2=2000&y2=200&z2=2000")
    assert response.status_code == 200
    
    data = response.json()
    assert len(data) == 0


def test_block_name_trimming(client: TestClient):
    """Test that block names are trimmed of whitespace."""
    block_data = {
        "name": "  minecraft:stone  ",
        "x": 0,
        "y": 0,
        "z": 0
    }
    response = client.post("/api/v1/blocks/", json=block_data)
    assert response.status_code == 201
    
    data = response.json()
    assert data["name"] == "minecraft:stone"  # Should be trimmed


def test_create_block_where_computer_exists(client: TestClient, session: Session):
    """Test that creating a block where a computer exists fails."""
    # Create a computer first
    computer = Computer(label="Test Computer", type="computer", x=50, y=64, z=50)
    session.add(computer)
    session.commit()
    
    # Try to create a block at the same coordinates
    block_data = {
        "name": "minecraft:stone",
        "x": 50,
        "y": 64,
        "z": 50
    }
    response = client.post("/api/v1/blocks/", json=block_data)
    assert response.status_code == 409  # Conflict
    assert "already exists" in response.json()["error"]["message"].lower()
    assert "computer" in response.json()["error"]["message"].lower()
    assert "(50, 64, 50)" in response.json()["error"]["message"]

