"""Block API endpoints."""
from fastapi import APIRouter, status

from app.core.database import SessionDep
from app.services.block_service import BlockService
from app.schemas.block import BlockCreate, BlockUpdate, BlockResponse

router = APIRouter(prefix="/blocks", tags=["blocks"])


@router.get("/", response_model=list[BlockResponse])
def get_blocks(session: SessionDep):
    """Get all blocks in the map."""
    service = BlockService(session)
    return service.get_all_blocks()


@router.get("/{x}/{y}/{z}", response_model=BlockResponse)
def get_block(x: int, y: int, z: int, session: SessionDep):
    """Get a specific block by coordinates."""
    service = BlockService(session)
    block = service.get_block_by_position(x, y, z)
    
    if not block:
        from fastapi import HTTPException
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Block not found at ({x}, {y}, {z})"
        )
    
    return block


@router.post("/", response_model=BlockResponse, status_code=status.HTTP_201_CREATED)
def create_block(block_data: BlockCreate, session: SessionDep):
    """Create a new block."""
    service = BlockService(session)
    return service.create_block(block_data)


@router.put("/{x}/{y}/{z}", response_model=BlockResponse)
def update_block(x: int, y: int, z: int, block_data: BlockUpdate, session: SessionDep):
    """Update an existing block."""
    service = BlockService(session)
    return service.update_block(x, y, z, block_data)


@router.delete("/{x}/{y}/{z}", status_code=status.HTTP_204_NO_CONTENT)
def delete_block(x: int, y: int, z: int, session: SessionDep):
    """Delete a block."""
    service = BlockService(session)
    service.delete_block(x, y, z)
    return None


@router.get("/area/", response_model=list[BlockResponse])
def get_blocks_in_area(
    x1: int, y1: int, z1: int,
    x2: int, y2: int, z2: int,
    session: SessionDep
):
    """Get all blocks within a 3D rectangular area."""
    service = BlockService(session)
    return service.get_blocks_in_area(x1, y1, z1, x2, y2, z2)

