"""Bounded fan-out with fresh, per-recipient authorization on every event."""

import asyncio
import json
from contextlib import suppress
from dataclasses import dataclass
from time import time
from fastapi import HTTPException, WebSocket
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool

from app.core.database import get_engine
from app.core.observability import observed
from app.models.auth import BrowserSession, User
from app.services.access import get_scope


@dataclass
class StreamContext:
    session_hash: str
    user_id: int
    org_id: int
    world_id: int
    dimension: str

    def scope(self):
        with Session(get_engine()) as session:
            record = session.get(BrowserSession, self.session_hash)
            user = session.get(User, self.user_id)
            if (
                not record
                or record.user_id != self.user_id
                or record.expires_at <= time()
                or not user
                or not user.enabled
                or user.org_id != self.org_id
            ):
                return None
            try:
                return get_scope(session, user, self.world_id, self.dimension)
            except HTTPException:
                return None


@dataclass
class Subscription:
    queue: asyncio.Queue
    context: StreamContext


class ClientEvents:
    def __init__(self):
        self.clients: dict[WebSocket, Subscription] = {}

    def subscribe(
        self, websocket: WebSocket, snapshot: dict | None, context: StreamContext
    ) -> asyncio.Queue:
        queue = asyncio.Queue(maxsize=256)
        if snapshot is not None:
            queue.put_nowait({"message": "snapshot", "data": snapshot})
        self.clients[websocket] = Subscription(queue, context)
        return queue

    def stop(self, websocket):
        subscription = self.clients.pop(websocket, None)
        if subscription:
            while not subscription.queue.empty():
                subscription.queue.get_nowait()
            subscription.queue.put_nowait(None)

    async def invalidate(self, *, org_id=None, user_id=None):
        for websocket, subscription in list(self.clients.items()):
            context = subscription.context
            if (org_id is None or context.org_id == org_id) and (
                user_id is None or context.user_id == user_id
            ):
                self.stop(websocket)

    @observed("stream.publish", trace_span=False)
    async def publish(self, message: str, data: dict):
        for websocket, subscription in list(self.clients.items()):
            scope = subscription.context.scope()
            if scope is None:
                self.stop(websocket)
            elif scope.allows(data, message):
                try:
                    subscription.queue.put_nowait({"message": message, "data": data})
                except asyncio.QueueFull:
                    self.stop(websocket)

    async def send(self, websocket: WebSocket, event: dict) -> bool:
        # Encoding a large terrain payload must not block skin/profile HTTP requests.
        encoded = await run_in_threadpool(json.dumps, event)
        subscription = self.clients.get(websocket)
        if subscription is None or subscription.context.scope() is None:
            self.stop(websocket)
            return False
        await asyncio.wait_for(websocket.send_text(encoded), timeout=5)
        return True

    async def write(self, websocket: WebSocket, queue: asyncio.Queue):
        while True:
            event = await queue.get()
            if event is None:
                with suppress(Exception):
                    await asyncio.wait_for(
                        websocket.close(
                            code=4003, reason="Resynchronize authorization"
                        ),
                        timeout=5,
                    )
                return
            await self.send(websocket, event)


client_events = ClientEvents()
