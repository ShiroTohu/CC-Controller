"""WebSocket connection manager for handling computer connections."""

import asyncio
from time import monotonic, time
from uuid import uuid4
from typing import Dict
from fastapi import HTTPException, WebSocket
from starlette.websockets import WebSocketDisconnect
from app.core.logging import get_logger
from app.schemas.filesystem import NamedFileEdit, SaveFile
from app.websockets.manual_control import ManualControl
from app.websockets.stationary_scan import StationaryScan
from app.websockets.building import BuildConnections
from app.websockets.terminal import TerminalControl

logger = get_logger(__name__)
PROGRAM_ACK_SECONDS = 5
DIRECTORY_ACK_SECONDS = 5


class ComputerConnectionManager:
    """Manages WebSocket connections for ComputerCraft computers."""

    def __init__(self):
        self._active_connections: Dict[int, WebSocket] = {}
        self._lock = asyncio.Lock()
        self._program_info = {}
        self._program_pending = {}
        self.manual = ManualControl(self)
        self.stationary_scan = StationaryScan(self)
        self.building = BuildConnections(self)
        self.terminal = TerminalControl(self)
        self._game_times = {}
        self._turtle_items = {}
        self._filesystem = set()
        self._directory_pending = {}
        self._file_read = set()
        self._file_pending = {}
        self._file_edit = set()
        self._file_edit_pending = {}
        self._mining = {}
        self._mining_probes = {}

    def set_mining_capability(self, computer_id, websocket, supported):
        if self.get_connection(computer_id) is websocket:
            if supported:
                self._mining[computer_id] = (0, None)
            else:
                self._mining.pop(computer_id, None)

    def supports_mining(self, computer_id):
        return computer_id in self._mining

    def set_mining_snapshot(self, computer_id, websocket, tick):
        if self.get_connection(computer_id) is websocket and self.supports_mining(computer_id):
            self._mining[computer_id] = monotonic(), tick
            pending = self._mining_probes.get(computer_id)
            if pending and pending[0] is websocket and pending[1] == tick.probe and not pending[2].done():
                pending[2].set_result(tick)

    async def probe_mining(self, computer_id):
        socket = self.get_connection(computer_id)
        if not socket or not self.supports_mining(computer_id):
            raise HTTPException(409, "A connected mining controller is required")
        if computer_id in self._mining_probes:
            raise HTTPException(409, "A Mine readiness check is already pending")
        future = asyncio.get_running_loop().create_future()
        request_id = uuid4().hex
        self._mining_probes[computer_id] = socket, request_id, future
        try:
            async with asyncio.timeout(4):
                await socket.send_json({"message": "mine_probe", "data": {"id": request_id}})
                tick = await future
            if self.get_connection(computer_id) is socket:
                return tick
        except (TimeoutError, OSError, RuntimeError, WebSocketDisconnect):
            pass
        finally:
            self._mining_probes.pop(computer_id, None)
        raise HTTPException(409, "Could not verify live Mine readiness on the turtle")

    def mining_snapshot(self, computer_id):
        received, tick = self._mining.get(computer_id, (0, None))
        return tick if monotonic() - received < 4 else None

    def action_pending(self, computer_id):
        return (
            computer_id in self.manual._pending
            or computer_id in self._program_pending
            or self.stationary_scan.active(computer_id)
            or self.terminal.active(computer_id)
        )

    def mining_executor_idle(self, computer_id):
        return (
            not self.manual.active(computer_id)
            and not self.action_pending(computer_id)
            and self.program_info(computer_id)["program_status"] == "idle"
        )

    @staticmethod
    def require_unreserved(computer_id):
        from sqlmodel import Session
        from app.core.database import get_engine
        from app.services.mine_runtime import unfinished_mine
        from app.services.build_runtime import unfinished_build

        with Session(get_engine()) as session:
            if unfinished_build(session, computer_id):
                raise HTTPException(409, "Finish or cancel Build before changing equipment or programs")
            if unfinished_mine(session, computer_id):
                raise HTTPException(409, "Finish or cancel Mine before changing equipment or programs")

    def set_file_edit(self, computer_id, websocket, supported):
        if self.get_connection(computer_id) is websocket:
            if supported:
                self._file_edit.add(computer_id)
            else:
                self._file_edit.discard(computer_id)

    def acknowledge_file_edit(self, computer_id, websocket, result):
        pending = self._file_edit_pending.get(computer_id)
        if pending and self.get_connection(computer_id) is websocket:
            connection, request_id, future = pending
            if (
                connection is websocket
                and result.request_id == request_id
                and not future.done()
            ):
                future.set_result(result.status)

    async def request_file_edit(self, computer_id, edit):
        websocket = self.get_connection(computer_id)
        if websocket is None:
            raise HTTPException(409, "Turtle is offline; changes are not queued")
        if computer_id not in self._file_edit:
            raise HTTPException(409, "Update the turtle controller to edit files")
        if computer_id in self._file_edit_pending:
            raise HTTPException(409, "Another file change is in progress")
        request_id = uuid4().hex
        future = asyncio.get_running_loop().create_future()
        pending = (websocket, request_id, future)
        self._file_edit_pending[computer_id] = pending
        command = {
            "request_id": request_id,
            "action": edit.action,
            "path": edit.path,
            "expires_at_ms": int((time() + DIRECTORY_ACK_SECONDS) * 1000),
        }
        try:
            async with asyncio.timeout(DIRECTORY_ACK_SECONDS):
                if isinstance(edit, SaveFile):
                    content = edit.content.encode("utf-8")
                    previous = edit.previous.encode("utf-8")
                    size = max(len(content), len(previous))
                    # Keep each frame below 16 KiB, including both versions of the text.
                    for offset in range(0, max(1, size), 2048):
                        if (
                            self.get_connection(computer_id) is not websocket
                            or future.done()
                        ):
                            break
                        end = offset + 2048
                        await websocket.send_json(
                            {
                                "message": "file_edit",
                                "data": {
                                    **command,
                                    "offset": offset,
                                    "content": content[offset:end].hex(),
                                    "previous": previous[offset:end].hex(),
                                    "final": end >= size,
                                },
                            }
                        )
                else:
                    if isinstance(edit, NamedFileEdit):
                        command["name"] = edit.name
                    await websocket.send_json({"message": "file_edit", "data": command})
                status = await future
            if status is None or self.get_connection(computer_id) is not websocket:
                raise HTTPException(
                    503, "Turtle connection changed; refresh to check the result"
                )
            if status == "forbidden":
                raise HTTPException(403, "This path cannot be changed")
            if status != "ok":
                raise HTTPException(
                    409,
                    {
                        "expired": "File change expired; try again",
                        "exists": "That name is already in use",
                        "missing": "File or parent folder no longer exists",
                        "conflict": "The file changed on the turtle since it was opened",
                    }.get(status, "The turtle could not change this file"),
                )
        except TimeoutError:
            raise HTTPException(
                504, "Turtle did not confirm the change; refresh to check the result"
            )
        except (OSError, RuntimeError, WebSocketDisconnect):
            raise HTTPException(
                503, "Turtle connection unavailable; refresh to check the result"
            )
        finally:
            if self._file_edit_pending.get(computer_id) is pending:
                self._file_edit_pending.pop(computer_id, None)
            if not future.done():
                future.cancel()

    def set_file_read(self, computer_id, websocket, supported):
        if self.get_connection(computer_id) is websocket:
            if supported:
                self._file_read.add(computer_id)
            else:
                self._file_read.discard(computer_id)

    def acknowledge_file(self, computer_id, websocket, chunk):
        pending = self._file_pending.get(computer_id)
        if (
            not pending
            or pending[0] is not websocket
            or self.get_connection(computer_id) is not websocket
        ):
            return
        _, request_id, future, path, content, expected_size = pending
        if chunk.request_id != request_id or future.done():
            return
        if chunk.status != "ok":
            future.set_result(
                HTTPException(
                    409,
                    {
                        "forbidden": "Controller credentials cannot be opened",
                        "too_large": "Files must be at most 64 KiB",
                        "not_file": "File no longer exists",
                        "expired": "File request expired; try again",
                    }.get(chunk.status, "Cannot read this file"),
                )
            )
            return
        data = bytes.fromhex(chunk.data_hex)
        if (
            chunk.path != path
            or chunk.offset != len(content)
            or (expected_size is not None and chunk.size != expected_size)
            or len(content) + len(data) > chunk.size
            or (not data and chunk.size != 0)
        ):
            future.set_result(
                HTTPException(502, "Turtle returned an inconsistent file")
            )
            return
        pending[5] = chunk.size
        content.extend(data)
        if len(content) == chunk.size:
            try:
                text = content.decode("utf-8")
                if "\x00" in text:
                    raise ValueError("Binary file")
                future.set_result({"path": path, "content": text})
            except (UnicodeDecodeError, ValueError):
                future.set_result(
                    HTTPException(422, "Only UTF-8 text files can be opened")
                )

    async def request_file(self, computer_id, path):
        websocket = self.get_connection(computer_id)
        if websocket is None:
            raise HTTPException(409, "Turtle is offline; file requests are not queued")
        if computer_id not in self._file_read:
            raise HTTPException(409, "Update the turtle controller to open files")
        if computer_id in self._file_pending:
            raise HTTPException(409, "A file is already loading; try again shortly")
        request_id = uuid4().hex
        future = asyncio.get_running_loop().create_future()
        pending = [websocket, request_id, future, path, bytearray(), None]
        self._file_pending[computer_id] = pending
        try:
            await asyncio.wait_for(
                websocket.send_json(
                    {
                        "message": "file_read",
                        "data": {
                            "request_id": request_id,
                            "path": path,
                            "expires_at_ms": int(
                                (time() + DIRECTORY_ACK_SECONDS) * 1000
                            ),
                        },
                    }
                ),
                timeout=2,
            )
            result = await asyncio.wait_for(future, timeout=DIRECTORY_ACK_SECONDS)
            if result is None or self.get_connection(computer_id) is not websocket:
                raise HTTPException(503, "Turtle connection changed; try again")
            if isinstance(result, HTTPException):
                raise result
            return result
        except TimeoutError:
            raise HTTPException(504, "Turtle did not return the file; try again")
        except (OSError, RuntimeError, WebSocketDisconnect):
            raise HTTPException(503, "Turtle connection unavailable")
        finally:
            if self._file_pending.get(computer_id) is pending:
                self._file_pending.pop(computer_id, None)
            if not future.done():
                future.cancel()

    def set_filesystem(self, computer_id, websocket, supported):
        if self.get_connection(computer_id) is websocket:
            if supported:
                self._filesystem.add(computer_id)
            else:
                self._filesystem.discard(computer_id)

    def filesystem_info(self, computer_id):
        return {
            "filesystem": computer_id in self._filesystem,
            "file_read": computer_id in self._file_read,
            "file_edit": computer_id in self._file_edit,
        }

    def _cancel_directory(self, computer_id):
        self._file_edit.discard(computer_id)
        editing = self._file_edit_pending.pop(computer_id, None)
        if editing and not editing[2].done():
            editing[2].set_result(None)
        self._file_read.discard(computer_id)
        reading = self._file_pending.pop(computer_id, None)
        if reading and not reading[2].done():
            reading[2].set_result(None)
        self._filesystem.discard(computer_id)
        pending = self._directory_pending.pop(computer_id, None)
        if pending and not pending[2].done():
            pending[2].set_result(None)

    def acknowledge_directory(self, computer_id, websocket, result):
        pending = self._directory_pending.get(computer_id)
        if (
            pending
            and self.get_connection(computer_id) is websocket
            and pending[0] is websocket
            and pending[1] == result.request_id
            and not pending[2].done()
        ):
            pending[2].set_result(result)

    async def request_directory(self, computer_id, query):
        websocket = self.get_connection(computer_id)
        if websocket is None:
            raise HTTPException(409, "Turtle is offline; file requests are not queued")
        if computer_id not in self._filesystem:
            raise HTTPException(409, "Update the turtle controller to browse files")
        if computer_id in self._directory_pending:
            raise HTTPException(
                409, "A directory request is already pending; retry shortly"
            )
        request_id = uuid4().hex
        future = asyncio.get_running_loop().create_future()
        pending = (websocket, request_id, future)
        self._directory_pending[computer_id] = pending
        try:
            await asyncio.wait_for(
                websocket.send_json(
                    {
                        "message": "directory_list",
                        "data": {
                            **query.model_dump(),
                            "request_id": request_id,
                            "expires_at_ms": int(
                                (time() + DIRECTORY_ACK_SECONDS) * 1000
                            ),
                        },
                    }
                ),
                timeout=2,
            )
            result = await asyncio.wait_for(future, timeout=DIRECTORY_ACK_SECONDS)
            if result is None or self.get_connection(computer_id) is not websocket:
                raise HTTPException(503, "Turtle connection changed; refresh to retry")
            if (
                result.path != query.path
                or result.offset != query.offset
                or (
                    result.next_offset is not None
                    and result.next_offset != query.offset + len(result.entries)
                )
                or (result.next_offset is not None and not result.entries)
            ):
                raise HTTPException(
                    502, "Turtle returned an inconsistent directory listing"
                )
            if result.status != "ok":
                raise HTTPException(
                    409,
                    {
                        "not_directory": "Folder no longer exists",
                        "expired": "File request expired; refresh to retry",
                        "too_large": "Folder exceeds directory listing limits",
                    }.get(result.status, "Cannot list this folder"),
                )
            return result
        except TimeoutError:
            raise HTTPException(
                504, "Turtle did not return a directory listing; refresh to retry"
            )
        except (OSError, RuntimeError, WebSocketDisconnect):
            raise HTTPException(503, "Turtle connection unavailable")
        finally:
            if self._directory_pending.get(computer_id) is pending:
                self._directory_pending.pop(computer_id, None)
            if not future.done():
                future.cancel()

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

    def set_turtle_items(self, computer_id, websocket, items, *, replace=False):
        if self.get_connection(computer_id) is not websocket:
            return
        if replace or items:
            previous = {} if replace else self.turtle_items(computer_id)
            self._turtle_items[computer_id] = {**previous, **items}

    def turtle_items(self, computer_id):
        return self._turtle_items.get(computer_id, {})

    def _cancel_program(self, computer_id):
        pending = self._program_pending.pop(computer_id, None)
        if pending and not pending[2].done():
            pending[2].set_result(None)

    def program_info(self, computer_id):
        info = self._program_info.get(computer_id, {})
        return {
            "manual_control": self.manual.supported(computer_id),
            "build_control": computer_id in self.building.snapshots,
            "program_control": info.get("supported", False),
            "program_status": info.get("status"),
            "update_control": info.get("update_supported", False),
            "update_available": info.get("update_available", False),
            "gps_config_control": info.get("gps_config_control", False),
            "terminal_control": info.get("terminal_control", False),
            "terminal_ready": info.get("terminal_ready", False)
            and not self.terminal.active(computer_id),
        }

    def set_program_info(
        self,
        computer_id,
        websocket,
        *,
        supported=None,
        status=None,
        update_supported=None,
        update_available=None,
        gps_config_control=None,
        terminal_control=None,
        terminal_ready=None,
    ):
        if self.get_connection(computer_id) is not websocket:
            return
        info = self._program_info.setdefault(computer_id, {})
        if supported is not None:
            info["supported"] = supported
        if status is not None:
            info["status"] = status
        if update_supported is not None:
            info["update_supported"] = update_supported
        if update_available is not None:
            info["update_available"] = update_available
        if gps_config_control is not None:
            info["gps_config_control"] = gps_config_control
        if terminal_control is not None:
            info["terminal_control"] = terminal_control
        if terminal_ready is not None:
            info["terminal_ready"] = terminal_ready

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
        if self.manual.active(computer_id) or computer_id in self.manual._pending:
            raise HTTPException(409, "End manual control before running a program")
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
        if action == "update":
            info = self.program_info(computer_id)
            if not info["update_control"]:
                raise HTTPException(
                    409, "Update this device manually once to enable website updates"
                )
            if info["program_status"] != "idle":
                raise HTTPException(
                    409, "Pause the turtle and wait for idle before updating"
                )
        program = "controller" if action == "update" else "explorer"
        request_id, status = await self._send_program_request(
            computer_id, websocket, program, {"action": action}
        )
        expected = (
            {"accepted", "already_running"}
            if action in {"start", "update"}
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
            "program": program,
            "action": action,
            "status": status,
        }

    async def request_auto_refuel(self, computer_id, enabled):
        websocket = self.get_connection(computer_id)
        if websocket is None:
            raise HTTPException(409, "Turtle is offline; commands are not queued")
        if "auto_refuel" not in self.turtle_items(computer_id):
            raise HTTPException(409, "Update the turtle controller to enable auto refuel")
        _, status = await self._send_program_request(
            computer_id, websocket, "refuel", {"enabled": enabled}
        )
        if status != "accepted":
            raise HTTPException(409, "Turtle did not save the auto-refuel setting")

    async def request_equipment_lock(self, computer_id, data):
        websocket = self.get_connection(computer_id)
        if websocket is None:
            raise HTTPException(409, "Turtle is offline; commands are not queued")
        items = self.turtle_items(computer_id)
        if "equipment_locks" not in items:
            raise HTTPException(
                409, "Update the turtle controller to enable equipment locks"
            )
        if data.locked and (
            data.item is None or items.get("equipped", {}).get(data.side) != data.item
        ):
            raise HTTPException(409, "The equipped item changed; refresh and try again")
        _, status = await self._send_program_request(
            computer_id, websocket, "equipment", data.model_dump()
        )
        if status != "accepted":
            raise HTTPException(
                409, "Turtle did not apply the equipment lock; refresh and try again"
            )

    async def request_equipment_equip(self, computer_id, data):
        websocket = self.get_connection(computer_id)
        if websocket is None:
            raise HTTPException(409, "Turtle is offline; commands are not queued")
        items = self.turtle_items(computer_id)
        if not items.get("equipment_equip"):
            raise HTTPException(409, "Update the turtle controller to equip upgrades")
        if items.get("equipment_locks", {}).get(data.side):
            raise HTTPException(409, "Unlock this side before changing its upgrade")
        equipped = items.get("equipped")
        slot = items.get("inventory", {}).get(str(data.slot), {})
        if (
            equipped is None
            or equipped.get(data.side) != data.expected_equipped
            or slot.get("name") != data.item
        ):
            raise HTTPException(409, "The inventory or equipment changed; try again")
        if (
            self.program_info(computer_id)["program_status"] != "idle"
            or self.manual.active(computer_id)
            or computer_id in self.manual._pending
        ):
            raise HTTPException(409, "Stop turtle activity before changing equipment")
        _, status = await self._send_program_request(
            computer_id,
            websocket,
            "equipment",
            {"action": "equip", **data.model_dump(exclude_none=True)},
        )
        if status != "accepted":
            detail = {
                "locked": "Unlock this side before changing its upgrade",
                "stale_items": "The inventory or equipment changed; try again",
                "no_space": "Make room in the inventory for the old upgrade",
                "invalid_upgrade": "This item cannot be equipped on the turtle",
                "busy": "Stop turtle activity before changing equipment",
            }
            raise HTTPException(
                409, detail.get(status, "Turtle did not equip the upgrade")
            )

    async def _send_program_request(self, computer_id, websocket, program, arguments):
        if self.terminal.active(computer_id):
            raise HTTPException(409, "Wait for the terminal command to finish")
        if self.stationary_scan.active(computer_id):
            raise HTTPException(409, "Wait for the stationary Geo Scanner request to finish")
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
                            "program": program,
                            **arguments,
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
            return request_id, status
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
            self.terminal.disconnect(computer_id)
            self.manual.cancel(computer_id)
            self.stationary_scan.disconnect(computer_id)
            self._cancel_directory(computer_id)
            self._program_info.pop(computer_id, None)
            self._game_times.pop(computer_id, None)
            self._turtle_items.pop(computer_id, None)
            self._mining.pop(computer_id, None)
            self.building.disconnect(computer_id)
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
                self._turtle_items.pop(computer_id, None)
                self._mining.pop(computer_id, None)
                self.building.disconnect(computer_id)
                self._cancel_program(computer_id)
                self.terminal.disconnect(computer_id)
                self.manual.cancel(computer_id)
                self.stationary_scan.disconnect(computer_id)
                self._cancel_directory(computer_id)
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
