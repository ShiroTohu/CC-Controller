"""Single-process, bounded fan-out. A slow browser must not block turtles."""
import asyncio
import json
from contextlib import suppress

from fastapi import WebSocket


class ClientEvents:
    def __init__(self):
        self.clients: dict[WebSocket, asyncio.Queue] = {}

    def subscribe(self, websocket: WebSocket, snapshot: dict) -> asyncio.Queue:
        queue = asyncio.Queue(maxsize=256)
        queue.put_nowait({"message": "snapshot", "data": snapshot})
        self.clients[websocket] = queue
        return queue

    async def publish(self, message: str, data: dict):
        for websocket, queue in list(self.clients.items()):
            try:
                queue.put_nowait({"message": message, "data": data})
            except asyncio.QueueFull:
                self.clients.pop(websocket, None)
                # Tell the writer to close; do not wait for a slow network here.
                while not queue.empty():
                    queue.get_nowait()
                queue.put_nowait(None)

    async def write(self, websocket: WebSocket, queue: asyncio.Queue):
        while True:
            event = await queue.get()
            if event is None:
                with suppress(Exception):
                    await asyncio.wait_for(websocket.close(code=1013), timeout=5)
                return
            await asyncio.wait_for(websocket.send_text(json.dumps(event)), timeout=5)


client_events = ClientEvents()
