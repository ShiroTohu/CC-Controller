"""Connection-local readiness probes, separate from the Mine executor."""
import asyncio
from time import monotonic
from uuid import uuid4

from fastapi import HTTPException


class BuildConnections:
    def __init__(self, manager):
        self.manager = manager
        self.snapshots = {}
        self.pending = {}

    def register(self, computer_id, socket, supported):
        if self.manager.get_connection(computer_id) is socket:
            self.disconnect(computer_id)
            if supported:
                self.snapshots[computer_id] = (socket, 0, None)

    def disconnect(self, computer_id):
        self.snapshots.pop(computer_id, None)
        pending = self.pending.pop(computer_id, None)
        if pending and not pending[2].done():
            pending[2].set_result(None)

    def snapshot(self, computer_id):
        socket, received, tick = self.snapshots.get(computer_id, (None, 0, None))
        return tick if (socket is self.manager.get_connection(computer_id)
                        and monotonic() - received < 4) else None

    def observe(self, computer_id, socket, tick):
        if (self.manager.get_connection(computer_id) is not socket
                or computer_id not in self.snapshots):
            raise ValueError("Register Build capability first")
        self.snapshots[computer_id] = socket, monotonic(), tick
        pending = self.pending.get(computer_id)
        if pending and pending[:2] == (socket, tick.probe) and not pending[2].done():
            pending[2].set_result(tick)

    async def probe(self, computer_id):
        socket = self.manager.get_connection(computer_id)
        if socket is None or computer_id not in self.snapshots:
            raise HTTPException(409, "Update the connected turtle controller to enable Build")
        if computer_id in self.pending:
            raise HTTPException(409, "Build readiness check is pending")
        future = asyncio.get_running_loop().create_future()
        request_id = uuid4().hex
        pending = self.pending[computer_id] = socket, request_id, future
        try:
            async with asyncio.timeout(4):
                await socket.send_json({"message": "build_probe", "data": {"id": request_id}})
                tick = await future
            if tick and socket is self.manager.get_connection(computer_id):
                return tick
        except (TimeoutError, OSError, RuntimeError):
            pass
        finally:
            if self.pending.get(computer_id) is pending:
                self.pending.pop(computer_id, None)
        raise HTTPException(409, "Could not verify live Build readiness")
