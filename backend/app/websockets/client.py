"""Read-only snapshot and live events for browser/Electron clients."""

import asyncio
from contextlib import suppress
from fastapi import APIRouter
from fastapi import HTTPException
from fastapi.websockets import WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from app.services.telemetry_service import snapshot, device_snapshot, map_snapshot
from app.services.terrain import CACHE_EPOCH, initial_anchor, stream_versions
from app.schemas.terrain import ChunkWatch
from app.websockets.events import StreamContext, client_events
from app.core.security import check_origin, find_session
from app.core.database import get_engine
from app.services.access import get_scope
from sqlmodel import Session
from app.core.rate_limits import rate_limits

router = APIRouter()
TERRAIN_WATCH_INTERVAL = 0.75


@router.websocket("/client/ws")
async def client_websocket_endpoint(
    websocket: WebSocket,
    world_id: int | None = None,
    dimension: str = "minecraft:overworld",
    progressive: bool = False,
    terrain: bool = False,
):
    try:
        check_origin(websocket.headers.get("origin"))
        rate_limits.consume(
            (
                "browser-connect-ip",
                websocket.client.host if websocket.client else "unknown",
            ),
            120,
        )
        with Session(get_engine()) as session:
            user, record = find_session(websocket, session)
            scope = get_scope(session, user, world_id, dimension)
            rate_limits.consume(("browser-connect-user", user.id), 30)
            context = StreamContext(
                record.token_hash, user.id, user.org_id, scope.world_id, dimension
            )
    except HTTPException as error:
        await websocket.accept()
        await websocket.close(
            code=4401
            if error.status_code == 401
            else 1013
            if error.status_code == 429
            else 4403
        )
        return
    await websocket.accept()
    if (
        sum(
            subscription.context.user_id == user.id
            for subscription in client_events.clients.values()
        )
        >= 8
    ):
        await websocket.close(code=1013, reason="Too many live connections")
        return
    # Subscribe BEFORE yielding to a snapshot worker. The bounded queue keeps
    # intervening observations, replayed after the snapshot so none are lost.
    queue = client_events.subscribe(websocket, None, context, chunked=terrain)
    watch = None
    first_watch = asyncio.Event()

    async def write():
        if terrain:
            devices = await run_in_threadpool(device_snapshot, scope)
            anchor = (
                None
                if devices["computers"]
                else await run_in_threadpool(initial_anchor, scope)
            )
            await client_events.send(
                websocket,
                {
                    "message": "devices",
                    "data": {**devices, "terrain": True, "anchor": anchor},
                },
            )
        elif progressive:
            devices = await run_in_threadpool(device_snapshot, scope)
            if await client_events.send(
                websocket, {"message": "devices", "data": devices}
            ):
                blocks = await run_in_threadpool(map_snapshot, scope)
                await client_events.send(
                    websocket,
                    {"message": "snapshot", "data": {**devices, "blocks": blocks}},
                )
        else:
            # Older clients still receive one snapshot, without blocking HTTP.
            data = await run_in_threadpool(snapshot, scope)
            await client_events.send(websocket, {"message": "snapshot", "data": data})
        await client_events.write(websocket, queue)

    writer = asyncio.create_task(write())

    async def receive():
        nonlocal watch
        while True:
            raw = await websocket.receive_text()
            if terrain:
                try:
                    watch = ChunkWatch.model_validate_json(raw)
                    if watch.chunks:
                        first_watch.set()
                except ValidationError:
                    client_events.stop(websocket, 1008, "Invalid terrain subscription")
                    await asyncio.Future()  # The writer sends the close reason.

    reader = asyncio.create_task(receive())

    async def watch_session():
        while True:
            await asyncio.sleep(2)
            if await run_in_threadpool(context.scope) is None:
                client_events.stop(websocket)
                return

    watchdog = asyncio.create_task(watch_session())

    async def watch_terrain():
        last_watch, last_versions = None, {}
        # The browser can initially watch no sections while discovery starts.
        # Respond as soon as the first real camera watch arrives, then coalesce
        # retargeting into the polling cadence.
        await first_watch.wait()
        assert watch is not None
        while True:
            current = watch
            if not current.chunks:
                await asyncio.sleep(TERRAIN_WATCH_INTERVAL)
                continue
            versions = await run_in_threadpool(
                stream_versions, context, {chunk.key() for chunk in current.chunks}
            )
            if versions is None:
                client_events.stop(websocket)
                return
            if watch is current:
                previous = last_versions if current is last_watch else {}
                changes = [
                    {"x": x, "y": y, "z": z, "revision": revision}
                    for (x, y, z), revision in versions.items()
                    if previous.get((x, y, z)) != revision
                ]
                if changes:
                    client_events.enqueue(
                        websocket,
                        {
                            "message": "terrain",
                            "data": {
                                "generation": current.generation,
                                "chunks": changes,
                                "cache_epoch": CACHE_EPOCH,
                            },
                        },
                    )
                last_watch, last_versions = current, versions
            await asyncio.sleep(TERRAIN_WATCH_INTERVAL)

    terrain_watcher = asyncio.create_task(watch_terrain()) if terrain else None
    tasks = [reader, writer, watchdog]
    if terrain_watcher:
        tasks.append(terrain_watcher)
    try:
        done, _ = await asyncio.wait(
            [writer, reader], return_when=asyncio.FIRST_COMPLETED
        )
        for task in done:
            task.result()
    except (WebSocketDisconnect, TimeoutError, RuntimeError, OSError):
        pass
    finally:
        client_events.clients.pop(websocket, None)
        for task in tasks:
            task.cancel()
            with suppress(
                asyncio.CancelledError,
                WebSocketDisconnect,
                RuntimeError,
                TimeoutError,
                OSError,
            ):
                await task
        with suppress(WebSocketDisconnect, RuntimeError, OSError):
            await websocket.close(code=1001)
