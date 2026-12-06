from fastapi import APIRouter, HTTPException, Query
from app.core.database import SessionDep
from app.schemas.block import BlockCreate, BlockUpdate, BlockResponse, BlockPropertiesPatch
from app.schemas.terrain import ChunkReads
from app.core.rate_limits import rate_limits
from app.services.access import RequestScope
from app.services.block_service import BlockService
from app.services.terrain import CACHE_EPOCH, chunk_index, chunk_versions, read_chunks
from app.services.telemetry_service import serialize
from app.websockets.events import client_events

router = APIRouter(prefix="/blocks", tags=["blocks"])


@router.get("/", response_model=list[BlockResponse], response_model_exclude_unset=True)
def get_blocks(session: SessionDep, scope: RequestScope):
    service = BlockService(session, scope)
    return [service.response(row) for row in service.get_all_blocks()]


@router.get("/area/", response_model=list[BlockResponse], response_model_exclude_unset=True)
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
    service = BlockService(session, scope)
    return [
        service.response(row)
        for row in service.get_blocks_in_area(x1, y1, z1, x2, y2, z2)
    ]


@router.post("/chunks")
def get_chunks(data: ChunkReads, session: SessionDep, scope: RequestScope, cache: bool = False):
    rate_limits.consume(("terrain-read", scope.user.id), 240, burst=40)
    chunks = read_chunks(session, scope, data.chunks)
    response = {"chunks": chunks}
    if cache and chunks:
        # The read takes versions before bodies. Verify them again before
        # allowing the result to be saved across browser sessions.
        versions = {(row["x"], row["y"], row["z"]): row["revision"] for row in chunks}
        if chunk_versions(session, scope, versions) == versions:
            response["cache_epoch"] = CACHE_EPOCH
    return response


@router.get("/chunk-index")
def get_chunk_index(
    session: SessionDep,
    scope: RequestScope,
    after: str | None = Query(None, pattern=r"^-?\d{1,7},-?\d{1,2},-?\d{1,7}$"),
):
    rate_limits.consume(("terrain-index", scope.user.id), 120, burst=12)
    return chunk_index(session, scope, tuple(map(int, after.split(","))) if after else None)


@router.get("/{x}/{y}/{z}", response_model=BlockResponse, response_model_exclude_unset=True)
def get_block(x: int, y: int, z: int, session: SessionDep, scope: RequestScope):
    service = BlockService(session, scope)
    row = service.get_block_by_position(x, y, z)
    if row is None:
        raise HTTPException(404, f"Block not found at ({x}, {y}, {z})")
    return service.response(row, details=True)


@router.patch("/{x}/{y}/{z}/properties", response_model=BlockResponse, response_model_exclude_unset=True)
async def patch_properties(
    x: int, y: int, z: int, data: BlockPropertiesPatch,
    session: SessionDep, scope: RequestScope,
):
    from starlette.concurrency import run_in_threadpool

    rate_limits.consume(("block-properties", scope.user.id), 120, burst=20)
    service = BlockService(session, scope)
    row = await run_in_threadpool(service.patch_properties, x, y, z, data)
    await client_events.publish("block", serialize(row))
    return service.response(row, details=True)


@router.post("/", response_model=BlockResponse, status_code=201, response_model_exclude_unset=True)
def create_block(data: BlockCreate, session: SessionDep, scope: RequestScope):
    service = BlockService(session, scope)
    return service.response(service.create_block(data))


@router.put("/{x}/{y}/{z}", response_model=BlockResponse, response_model_exclude_unset=True)
def update_block(
    x: int, y: int, z: int, data: BlockUpdate, session: SessionDep, scope: RequestScope
):
    service = BlockService(session, scope)
    return service.response(service.update_block(x, y, z, data))


@router.delete("/{x}/{y}/{z}", status_code=204)
def delete_block(x: int, y: int, z: int, session: SessionDep, scope: RequestScope):
    BlockService(session, scope).delete_block(x, y, z)
