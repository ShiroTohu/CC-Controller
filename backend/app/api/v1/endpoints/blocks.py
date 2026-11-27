from fastapi import APIRouter, HTTPException
from app.core.database import SessionDep
from app.schemas.block import BlockCreate, BlockUpdate, BlockResponse
from app.services.access import RequestScope
from app.services.block_service import BlockService

router = APIRouter(prefix="/blocks", tags=["blocks"])


@router.get("/", response_model=list[BlockResponse])
def get_blocks(session: SessionDep, scope: RequestScope):
    return BlockService(session, scope).get_all_blocks()


@router.get("/area/", response_model=list[BlockResponse])
def get_blocks_in_area(
    x1: int,
    y1: int,
    z1: int,
    x2: int,
    y2: int,
    z2: int,
    session: SessionDep,
    scope: RequestScope,
):
    return BlockService(session, scope).get_blocks_in_area(x1, y1, z1, x2, y2, z2)


@router.get("/{x}/{y}/{z}", response_model=BlockResponse)
def get_block(x: int, y: int, z: int, session: SessionDep, scope: RequestScope):
    row = BlockService(session, scope).get_block_by_position(x, y, z)
    if row is None:
        raise HTTPException(404, f"Block not found at ({x}, {y}, {z})")
    return row


@router.post("/", response_model=BlockResponse, status_code=201)
def create_block(data: BlockCreate, session: SessionDep, scope: RequestScope):
    return BlockService(session, scope).create_block(data)


@router.put("/{x}/{y}/{z}", response_model=BlockResponse)
def update_block(
    x: int, y: int, z: int, data: BlockUpdate, session: SessionDep, scope: RequestScope
):
    return BlockService(session, scope).update_block(x, y, z, data)


@router.delete("/{x}/{y}/{z}", status_code=204)
def delete_block(x: int, y: int, z: int, session: SessionDep, scope: RequestScope):
    BlockService(session, scope).delete_block(x, y, z)
