from fastapi import APIRouter, HTTPException, Query
from app.core.database import SessionDep
from app.schemas.block import BlockCreate, BlockUpdate, BlockResponse
from app.schemas.terrain import ChunkReads
from app.core.rate_limits import rate_limits
from app.services.access import RequestScope
from app.services.block_service import BlockService
from app.services.terrain import chunk_index, read_chunks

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


@router.post("/chunks")
def get_chunks(data: ChunkReads, session: SessionDep, scope: RequestScope):
    rate_limits.consume(("terrain-read", scope.user.id), 240, burst=40)
    return {"chunks": read_chunks(session, scope, data.chunks)}


@router.get("/chunk-index")
def get_chunk_index(
    session: SessionDep,
    scope: RequestScope,
    after: str | None = Query(None, pattern=r"^-?\d{1,7},-?\d{1,2},-?\d{1,7}$"),
):
    rate_limits.consume(("terrain-index", scope.user.id), 120, burst=12)
    return chunk_index(session, scope, tuple(map(int, after.split(","))) if after else None)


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
