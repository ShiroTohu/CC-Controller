"""Read-only snapshot and live events for browser/Electron clients."""
import asyncio
from contextlib import suppress
from fastapi import APIRouter
from fastapi.websockets import WebSocket, WebSocketDisconnect

from app.services.telemetry_service import snapshot
from app.websockets.events import client_events

router = APIRouter()


@router.websocket("/client/ws")
async def client_websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    # No await between snapshot capture and subscription: incremental events
    # cannot overtake the initial state on this single-worker development server.
    queue = client_events.subscribe(websocket, snapshot())
    writer = asyncio.create_task(client_events.write(websocket, queue))

    async def receive():
        while True:
            # This stream deliberately does not execute commands from clients.
            await websocket.receive_text()

    reader = asyncio.create_task(receive())
    try:
        done, _ = await asyncio.wait([writer, reader], return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
    except (WebSocketDisconnect, TimeoutError, RuntimeError, OSError):
        pass
    finally:
        client_events.clients.pop(websocket, None)
        for task in (reader, writer):
            task.cancel()
            with suppress(asyncio.CancelledError, WebSocketDisconnect, RuntimeError, TimeoutError, OSError):
                await task
        with suppress(WebSocketDisconnect, RuntimeError, OSError):
            await websocket.close(code=1001)
