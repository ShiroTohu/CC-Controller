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
    chunked: bool


@dataclass
class StreamClosed:
    code: int
    reason: str


class ClientEvents:
    def __init__(self):
        self.clients: dict[WebSocket, Subscription] = {}

    def subscribe(
        self,
        websocket: WebSocket,
        snapshot: dict | None,
        context: StreamContext,
        *,
        chunked=False,
    ) -> asyncio.Queue:
        queue = asyncio.Queue(maxsize=256)
        if snapshot is not None:
            queue.put_nowait({"message": "snapshot", "data": snapshot})
        self.clients[websocket] = Subscription(queue, context, chunked)
        return queue

    def stop(self, websocket, code=4003, reason="Resynchronize authorization"):
        subscription = self.clients.pop(websocket, None)
        if subscription:
            while not subscription.queue.empty():
                subscription.queue.get_nowait()
            subscription.queue.put_nowait(StreamClosed(code, reason))

    def enqueue(self, websocket, event):
        subscription = self.clients.get(websocket)
        if subscription is None:
            return
        try:
            subscription.queue.put_nowait(event)
        except asyncio.QueueFull:
            self.stop(websocket, 1013, "World update backlog exceeded")

    async def invalidate(self, *, org_id=None, user_id=None):
        for websocket, subscription in list(self.clients.items()):
            context = subscription.context
            if (org_id is None or context.org_id == org_id) and (
                user_id is None or context.user_id == user_id
            ):
                self.stop(websocket)

    @observed("stream.publish", trace_span=False)
    async def publish(self, message: str, data: dict):
        await self.publish_batch(message, [data])

    async def publish_batch(self, message: str, rows: list[dict]):
        if not rows:
            return
        for websocket, subscription in list(self.clients.items()):
            if subscription.chunked and message == "block":
                continue
            scope = await run_in_threadpool(subscription.context.scope)
            if self.clients.get(websocket) is not subscription:
                continue
            if scope is None:
                self.stop(websocket)
            else:
                for row in rows:
                    if scope.allows(row, message):
                        self.enqueue(websocket, {"message": message, "data": row})

    async def send(self, websocket: WebSocket, event: dict) -> bool:
        # Encoding a large terrain payload must not block skin/profile HTTP requests.
        encoded = await run_in_threadpool(json.dumps, event)
        subscription = self.clients.get(websocket)
        if subscription is None:
            return False
        if await run_in_threadpool(subscription.context.scope) is None:
            self.stop(websocket)
            return False
        if self.clients.get(websocket) is not subscription:
            return False
        await asyncio.wait_for(websocket.send_text(encoded), timeout=5)
        return True

    async def write(self, websocket: WebSocket, queue: asyncio.Queue):
        while True:
            event = await queue.get()
            if isinstance(event, StreamClosed):
                with suppress(Exception):
                    await asyncio.wait_for(
                        websocket.close(code=event.code, reason=event.reason),
                        timeout=5,
                    )
                return
            await self.send(websocket, event)


client_events = ClientEvents()
