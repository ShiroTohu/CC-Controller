"""Relay one owner-authorized command to a controller, without a shell on the server."""

import asyncio
from time import time
from uuid import uuid4

from fastapi import HTTPException, WebSocket, WebSocketDisconnect

from app.schemas.terminal import TerminalResult

START_SECONDS = 5
REPLY_SECONDS = 22


class TerminalControl:
    def __init__(self, manager):
        self.manager = manager
        self._pending: dict[
            int, tuple[WebSocket, str, asyncio.Future[TerminalResult | None]]
        ] = {}

    def active(self, computer_id: int) -> bool:
        return computer_id in self._pending

    def disconnect(self, computer_id: int):
        pending = self._pending.pop(computer_id, None)
        if pending and not pending[2].done():
            pending[2].set_result(None)

    def acknowledge(self, computer_id: int, socket: WebSocket, result: TerminalResult):
        pending = self._pending.get(computer_id)
        if (
            pending
            and pending[0] is socket
            and self.manager.get_connection(computer_id) is socket
            and pending[1] == result.request_id
            and not pending[2].done()
        ):
            pending[2].set_result(result)

    async def request(self, computer_id: int, command: str) -> TerminalResult:
        socket = self.manager.get_connection(computer_id)
        if socket is None:
            raise HTTPException(409, "Turtle is offline; commands are not queued")
        info = self.manager.program_info(computer_id)
        if not info["terminal_control"]:
            raise HTTPException(409, "Update the turtle controller to use Terminal")
        if not info["terminal_ready"] or not self.manager.mining_executor_idle(computer_id):
            raise HTTPException(409, "Wait until the turtle is idle")
        self.manager.require_unreserved(computer_id)
        request_id = uuid4().hex
        future = asyncio.get_running_loop().create_future()
        pending = (socket, request_id, future)
        self._pending[computer_id] = pending
        try:
            async with asyncio.timeout(REPLY_SECONDS):
                await asyncio.wait_for(
                    socket.send_json(
                        {
                            "message": "terminal_command",
                            "data": {
                                "request_id": request_id,
                                "command": command,
                                "expires_at_ms": int((time() + START_SECONDS) * 1000),
                            },
                        }
                    ),
                    timeout=2,
                )
                result = await future
            if result is None or self.manager.get_connection(computer_id) is not socket:
                raise HTTPException(503, "Turtle disconnected; command outcome is unknown")
            if result.status in {"busy", "expired"}:
                raise HTTPException(
                    409,
                    "Turtle is busy; command did not start"
                    if result.status == "busy"
                    else "Command expired before it started",
                )
            return result
        except TimeoutError as error:
            raise HTTPException(504, "No command result; it was not retried") from error
        except (OSError, RuntimeError, WebSocketDisconnect) as error:
            raise HTTPException(503, "Could not confirm command delivery") from error
        finally:
            if self._pending.get(computer_id) is pending:
                self._pending.pop(computer_id, None)
            if not future.done():
                future.cancel()
