"""WebSocket connection manager for handling computer connections."""

import asyncio
from time import time
from uuid import uuid4
from typing import Dict
from fastapi import HTTPException, WebSocket
from starlette.websockets import WebSocketDisconnect
from app.core.logging import get_logger

logger = get_logger(__name__)
PROGRAM_ACK_SECONDS = 5


class ComputerConnectionManager:
    """Manages WebSocket connections for ComputerCraft computers."""

    def __init__(self):
        self._active_connections: Dict[int, WebSocket] = {}
        self._lock = asyncio.Lock()
        self._program_info = {}
        self._program_pending = {}
        self._game_times = {}

    def set_game_time(self, computer_id, websocket, value):
        if self.get_connection(computer_id) is not websocket:
            return
        if value is None:
            self._game_times.pop(computer_id, None)
        else:
            self._game_times[computer_id] = {
                "game_time": value,
                "game_time_observed_at": int(time() * 1000),
            }

    def game_time_info(self, computer_id):
        return dict(self._game_times.get(computer_id, {}))

    def _cancel_program(self, computer_id):
        pending = self._program_pending.pop(computer_id, None)
        if pending and not pending[2].done():
            pending[2].set_result(None)

    def program_info(self, computer_id):
        info = self._program_info.get(computer_id, {})
        return {
            "program_control": info.get("supported", False),
            "program_status": info.get("status"),
        }

    def set_program_info(self, computer_id, websocket, *, supported=None, status=None):
        if self.get_connection(computer_id) is not websocket:
            return
        info = self._program_info.setdefault(computer_id, {})
        if supported is not None:
            info["supported"] = supported
        if status is not None:
            info["status"] = status

    def acknowledge_program(self, computer_id, websocket, request_id, status):
        pending = self._program_pending.get(computer_id)
        if (
            pending
            and pending[0] is websocket
            and pending[1] == request_id
            and not pending[2].done()
        ):
            pending[2].set_result(status)

    async def request_program(self, computer_id, action):
        websocket = self.get_connection(computer_id)
        if websocket is None:
            raise HTTPException(409, "Turtle is offline; commands are not queued")
        if not self.program_info(computer_id)["program_control"]:
            raise HTTPException(
                409, "Update the turtle controller to enable remote programs"
            )
        if computer_id in self._program_pending:
            raise HTTPException(
                409, "A program request is already awaiting acknowledgement"
            )
        request_id = uuid4().hex
        future = asyncio.get_running_loop().create_future()
        pending = (websocket, request_id, future)
        self._program_pending[computer_id] = pending
        try:
            await asyncio.wait_for(
                websocket.send_json(
                    {
                        "message": "program_control",
                        "data": {
                            "request_id": request_id,
                            "program": "explorer",
                            "action": action,
                            "expires_at_ms": int((time() + PROGRAM_ACK_SECONDS) * 1000),
                        },
                    }
                ),
                timeout=2,
            )
            status = await asyncio.wait_for(future, timeout=PROGRAM_ACK_SECONDS)
            if status is None:
                raise HTTPException(
                    503, "Connection changed before acknowledgement; outcome unknown"
                )
            expected = (
                {"accepted", "already_running"}
                if action == "start"
                else {"pausing", "idle"}
            )
            if (
                status in {"accepted", "already_running", "pausing", "idle"}
                and status not in expected
            ):
                raise HTTPException(
                    502, "Turtle returned an inconsistent program acknowledgement"
                )
            if status not in expected:
                detail = {
                    "busy": "Turtle is busy or still stopping",
                    "expired": "Request expired before execution",
                    "unsupported": "Update the turtle controller to enable remote programs",
                    "error": "Turtle rejected the program request",
                }
                raise HTTPException(
                    409, detail.get(status, "Turtle rejected the program request")
                )
            return {
                "request_id": request_id,
                "computer_id": computer_id,
                "program": "explorer",
                "action": action,
                "status": status,
            }
        except TimeoutError:
            raise HTTPException(
                504,
                "No acknowledgement; outcome unknown. Check the turtle before retrying",
            )
        except (OSError, RuntimeError, WebSocketDisconnect):
            raise HTTPException(503, "Could not confirm delivery; outcome unknown")
        finally:
            if self._program_pending.get(computer_id) is pending:
                self._program_pending.pop(computer_id, None)
            if not future.done():
                future.cancel()

    async def connect(self, computer_id: int, websocket: WebSocket):
        """
        Register a new computer connection.

        Args:
            computer_id: The computer's ID
            websocket: The WebSocket connection
        """
        await websocket.accept()
        async with self._lock:
            self._cancel_program(computer_id)
            self._program_info.pop(computer_id, None)
            self._game_times.pop(computer_id, None)
            self._active_connections[computer_id] = websocket
        logger.info(
            f"Computer {computer_id} connected. Total active: {len(self._active_connections)}"
        )

    async def disconnect(self, computer_id: int, websocket: WebSocket | None = None):
        """
        Remove a computer connection.

        Args:
            computer_id: The computer's ID
        """
        async with self._lock:
            if (
                websocket is not None
                and self._active_connections.get(computer_id) is not websocket
            ):
                return False
            if computer_id in self._active_connections:
                del self._active_connections[computer_id]
                self._program_info.pop(computer_id, None)
                self._game_times.pop(computer_id, None)
                self._cancel_program(computer_id)
                logger.info(
                    f"Computer {computer_id} disconnected. Total active: {len(self._active_connections)}"
                )
                return True
        return False

    def get_connection(self, computer_id: int) -> WebSocket | None:
        """
        Get a computer's WebSocket connection.

        Args:
            computer_id: The computer's ID

        Returns:
            The WebSocket connection if found, None otherwise
        """
        return self._active_connections.get(computer_id)

    def is_connected(self, computer_id: int) -> bool:
        """
        Check if a computer is currently connected.

        Args:
            computer_id: The computer's ID

        Returns:
            True if connected, False otherwise
        """
        return computer_id in self._active_connections

    def get_active_ids(self) -> list[int]:
        """
        Get list of all connected computer IDs.

        Returns:
            List of computer IDs
        """
        return list(self._active_connections.keys())

    def get_connection_count(self) -> int:
        """
        Get the number of active connections.

        Returns:
            Number of active connections
        """
        return len(self._active_connections)

    async def send_to_computer(self, computer_id: int, message: str):
        """
        Send a message to a specific computer.

        Args:
            computer_id: The computer's ID
            message: The message to send

        Raises:
            ValueError: If computer is not connected
            Exception: If sending fails
        """
        websocket = self.get_connection(computer_id)
        if not websocket:
            raise ValueError(f"Computer {computer_id} is not connected")

        try:
            await websocket.send_text(message)
            logger.debug(f"Sent message to computer {computer_id}: {message}")
        except Exception as e:
            logger.error(f"Failed to send message to computer {computer_id}: {e}")
            # Remove the connection if it's dead
            await self.disconnect(computer_id, websocket)
            raise

    async def broadcast(self, message: str, exclude: list[int] | None = None):
        """
        Broadcast a message to all connected computers.

        Args:
            message: The message to broadcast
            exclude: Optional list of computer IDs to exclude
        """
        exclude = exclude or []
        failed_ids = []

        for computer_id, websocket in self._active_connections.items():
            if computer_id in exclude:
                continue

            try:
                await websocket.send_text(message)
            except Exception as e:
                logger.error(f"Failed to broadcast to computer {computer_id}: {e}")
                failed_ids.append(computer_id)

        # Clean up failed connections
        for computer_id in failed_ids:
            await self.disconnect(computer_id)


# Global singleton instance
computer_manager = ComputerConnectionManager()
