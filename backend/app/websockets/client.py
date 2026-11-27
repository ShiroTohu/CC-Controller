"""Read-only snapshot and live events for browser/Electron clients."""

import asyncio
from contextlib import suppress
from fastapi import APIRouter
from fastapi import HTTPException
from fastapi.websockets import WebSocket, WebSocketDisconnect

from app.services.telemetry_service import snapshot
from app.websockets.events import StreamContext, client_events
from app.core.security import check_origin, find_session
from app.core.database import get_engine
from app.services.access import get_scope
from sqlmodel import Session
from app.core.rate_limits import rate_limits

router = APIRouter()


@router.websocket("/client/ws")
async def client_websocket_endpoint(
    websocket: WebSocket,
    world_id: int | None = None,
    dimension: str = "minecraft:overworld",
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
    # No await between snapshot capture and subscription: incremental events
    # cannot overtake the initial state on this single-worker development server.
    queue = client_events.subscribe(websocket, snapshot(scope), context)
    writer = asyncio.create_task(client_events.write(websocket, queue))

    async def receive():
        while True:
            # This stream deliberately does not execute commands from clients.
            await websocket.receive_text()

    reader = asyncio.create_task(receive())

    async def watch_session():
        while True:
            await asyncio.sleep(2)
            if context.scope() is None:
                client_events.stop(websocket)
                return

    watchdog = asyncio.create_task(watch_session())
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
        for task in (reader, writer, watchdog):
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
