from fastapi import APIRouter
from sqlmodel import select
from api.src.api.models.blocks import Block

router = APIRouter()

@router.get("/map/", tags=["map"])
def get_map_data() -> list[Block]:
    """Get the map data"""
    return session.exec(select(Block)).all()

@router.put("/map/add/", tags=["map"])
def add_block(block: Block):
    """Add a block to the map"""
    return block

@router.delete("/map/remove/", tags=["map"])
def remove_block(block: Block):
    """Remove a block from the map"""
    return block

