from fastapi import APIRouter
from sqlmodel import select
from app.models.blocks import Block
from app.dependencies import SessionDep

router = APIRouter(
    prefix="/blocks",
    tags=["blocks"]
)

@router.get("/")
def get_map_data() -> list[Block]:
    """Get the map data"""
    return session.exec(select(Block)).all()

@router.post("/")
def add_block(block: Block):
    """Add a block to the map""" 
    return block

@router.delete("/")
def remove_block(block: Block):
    """Remove a block from the map"""
    return block

@router.put("/")
def update_block(block: Block):
    """Update a block on the map"""
    return block
