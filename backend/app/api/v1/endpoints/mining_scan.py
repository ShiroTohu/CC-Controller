"""On-demand, stationary terrain scans requested by an authorized operator."""

import asyncio
from time import monotonic
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException

from app.schemas.mining_scan import StationaryScanRequest, StationaryScanSummary
from app.services.access import RequestScope
from app.services.mining_scan import stationary_scan

router = APIRouter(prefix="/mining/search", tags=["mining"])
_replays = {}
REPLAY_SECONDS = 60
MAX_REPLAYS = 1024


@router.post("/scan", response_model=StationaryScanSummary)
async def scan(
    data: StationaryScanRequest,
    scope: RequestScope,
    idempotency_key: Annotated[str | None, Header(min_length=1, max_length=128)] = None,
):
    if idempotency_key is None:
        return await stationary_scan(scope, data)
    now = monotonic()
    for key, (_, expiry, task) in list(_replays.items()):
        if task.done() and now >= expiry:
            del _replays[key]
    key = scope.user.id, idempotency_key
    signature = scope.user.org_id, scope.world_id, scope.dimension, data
    previous = _replays.get(key)
    if previous is not None:
        if previous[0] != signature:
            raise HTTPException(
                409, "Idempotency-Key already used with a different scan"
            )
        return await asyncio.shield(previous[2])
    if len(_replays) >= MAX_REPLAYS:
        raise HTTPException(
            429, "Too many recent scan requests", headers={"Retry-After": "10"}
        )
    task = asyncio.create_task(stationary_scan(scope, data))
    _replays[key] = signature, now + REPLAY_SECONDS, task
    # Observe failures even when the initial browser request was cancelled.
    task.add_done_callback(
        lambda finished: None if finished.cancelled() else finished.exception()
    )
    return await asyncio.shield(task)
