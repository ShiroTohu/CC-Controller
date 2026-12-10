"""Connection-bound stationary scans. Each command is sent once."""

import asyncio
from dataclasses import dataclass
from math import ceil
from time import monotonic, time
from uuid import uuid4

from fastapi import HTTPException, WebSocket, WebSocketDisconnect

from app.schemas.mining_scan import ScanPose, StationaryScanResult

SCAN_ACK_SECONDS = 10

REJECTION_DETAILS = {
    "busy": "Turtle is busy",
    "expired": "Geo Scanner request expired before completion",
    "stale": "Turtle pose changed during the Geo Scanner request",
    "missing": "Equip a supported Geo Scanner on the turtle",
    "unsupported": "The equipped Geo Scanner does not expose a supported scan operation",
    "fuel": "No affordable scan radius can preserve the turtle's return fuel reserve",
    "range": "The selected Search area is beyond the configured scanner radius",
    "error": "Geo Scanner could not complete the scan",
}


@dataclass(frozen=True)
class ScanUploadScope:
    operator_id: int
    owner_id: int
    org_id: int
    world_id: int
    dimension: str


@dataclass(frozen=True)
class ScanUpload:
    request_id: str
    scope: ScanUploadScope
    pose: ScanPose
    radius: int


@dataclass
class PendingScan:
    socket: WebSocket
    id: str
    expected: ScanPose
    deadline: float
    future: asyncio.Future[StationaryScanResult | None]
    full: bool = False
    stale: bool = False


class StationaryScan:
    def __init__(self, manager):
        self.manager = manager
        self._supported = set()
        self._supports_runs = set()
        self._supports_full = set()
        self._supports_manual_control = set()
        self._pending: dict[int, PendingScan] = {}
        self._uploads: dict[int, ScanUpload] = {}

    def active(self, computer_id: int) -> bool:
        return computer_id in self._pending

    def supports_full(self, computer_id: int) -> bool:
        return computer_id in self._supports_full

    def supports_manual_control(self, computer_id: int) -> bool:
        return computer_id in self._supports_manual_control

    def register(
        self,
        computer_id: int,
        socket: WebSocket,
        supported: bool,
        supports_runs: bool,
        supports_full: bool,
        supports_manual_control: bool,
    ):
        if self.manager.get_connection(computer_id) is socket:
            self.disconnect(computer_id)
            if supported:
                self._supported.add(computer_id)
                if supports_runs:
                    self._supports_runs.add(computer_id)
                if supports_full:
                    self._supports_full.add(computer_id)
                    if supports_manual_control:
                        self._supports_manual_control.add(computer_id)

    def disconnect(self, computer_id: int):
        self._supported.discard(computer_id)
        self._supports_runs.discard(computer_id)
        self._supports_full.discard(computer_id)
        self._supports_manual_control.discard(computer_id)
        self._uploads.pop(computer_id, None)
        pending = self._pending.pop(computer_id, None)
        if pending and not pending.future.done():
            pending.future.set_result(None)

    def observe_pose(self, computer_id: int, socket: WebSocket, position: dict):
        pending = self._pending.get(computer_id)
        if (
            pending
            and pending.socket is socket
            and any(position[axis] != value for axis, value in pending.expected)
        ):
            # Keep the lease until the device settles or the command expires.
            pending.stale = True

    def acknowledge(
        self, computer_id: int, socket: WebSocket, result: StationaryScanResult
    ):
        pending = self._pending.get(computer_id)
        if (
            pending
            and pending.socket is socket
            and self.manager.get_connection(computer_id) is socket
            and pending.id == result.request_id
            and not pending.future.done()
            and monotonic() < pending.deadline
        ):
            pending.future.set_result(result)

    def upload_permit(self, computer_id: int, request_id: str) -> ScanUpload:
        upload = self._uploads.get(computer_id)
        if upload and upload.request_id == request_id:
            return upload
        pending = self._pending.get(computer_id)
        if pending and pending.full and pending.id == request_id and not pending.stale:
            raise HTTPException(503, "Waiting for Geo Scanner acknowledgement")
        raise HTTPException(
            409, "Geo Scanner upload was superseded or the turtle disconnected"
        )

    async def request(
        self,
        computer_id: int,
        expected: ScanPose,
        arguments: dict,
        *,
        upload_scope: ScanUploadScope | None = None,
        manual_session_id: str | None = None,
    ):
        full = upload_scope is not None
        socket = self.manager.get_connection(computer_id)
        if socket is None:
            raise HTTPException(409, "Turtle is offline; scans are not queued")
        if full and not self.supports_full(computer_id):
            raise HTTPException(
                409, "Update the turtle controller for manual Geo Scanner scans"
            )
        if not full and computer_id not in self._supported:
            raise HTTPException(
                409, "Update the turtle controller to enable Geo Scanner Search"
            )
        if (
            not full
            and "mask" in arguments["selection"]
            and computer_id not in self._supports_runs
        ):
            raise HTTPException(
                409, "Update the turtle controller to scan exact Search areas"
            )
        if self.active(computer_id):
            raise HTTPException(409, "A Geo Scanner request is already pending")
        if manual_session_id is not None:
            if upload_scope is None or not self.supports_manual_control(computer_id):
                raise HTTPException(
                    409, "Update the turtle controller to scan during manual control"
                )
            if self.manager.action_pending(computer_id):
                raise HTTPException(
                    409, "A turtle action is still awaiting acknowledgement"
                )
            expires_at_ms = self.manager.manual.renew_for_scan(
                computer_id, upload_scope.operator_id, manual_session_id
            )
            arguments = {
                **arguments,
                "session_id": manual_session_id,
                "lease_expires_at_ms": expires_at_ms,
            }
        elif not self.manager.mining_executor_idle(computer_id):
            raise HTTPException(409, "Turtle is busy")
        future = asyncio.get_running_loop().create_future()
        pending = PendingScan(
            socket,
            uuid4().hex,
            expected,
            monotonic() + SCAN_ACK_SECONDS,
            future,
            full=full,
        )
        self._pending[computer_id] = pending
        try:
            async with asyncio.timeout(SCAN_ACK_SECONDS):
                await socket.send_json(
                    {
                        "message": "stationary_scan",
                        "data": {
                            **arguments,
                            "request_id": pending.id,
                            "expected": expected.model_dump(),
                            "expires_at_ms": int((time() + SCAN_ACK_SECONDS) * 1000),
                        },
                    }
                )
                result = await future
            if result is None or self.manager.get_connection(computer_id) is not socket:
                raise HTTPException(
                    503, "Turtle connection changed before confirming the scan"
                )
            if pending.stale or (result.status == "ok" and result.pose != expected):
                raise HTTPException(409, REJECTION_DETAILS["stale"])
            if result.status == "cooldown":
                seconds = ceil((result.cooldown_ms or 2000) / 1000)
                raise HTTPException(
                    429,
                    "Geo Scanner is cooling down",
                    headers={"Retry-After": str(seconds)},
                )
            if result.status != "ok":
                raise HTTPException(409, REJECTION_DETAILS[result.status])
            if upload_scope is not None:
                if result.radius is None or result.observations:
                    raise HTTPException(502, "Invalid manual Geo Scanner acknowledgement")
                self._uploads[computer_id] = ScanUpload(
                    pending.id, upload_scope, expected, result.radius
                )
            return result
        except TimeoutError as error:
            raise HTTPException(
                504, "Scan was not confirmed; it was not retried"
            ) from error
        except (OSError, RuntimeError, WebSocketDisconnect) as error:
            raise HTTPException(
                503, "Turtle connection unavailable; scan was not retried"
            ) from error
        finally:
            if self._pending.get(computer_id) is pending:
                self._pending.pop(computer_id)
            if not future.done():
                future.cancel()
