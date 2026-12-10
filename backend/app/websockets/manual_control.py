"""Short-lived, connection-bound manual control. Never queues or retries movement."""

import asyncio
from secrets import compare_digest
from time import monotonic, time
from uuid import uuid4
from fastapi import HTTPException
from starlette.websockets import WebSocketDisconnect

LEASE_SECONDS = 15
ACK_SECONDS = 5
MOVEMENTS = {"forward", "back", "turnLeft", "turnRight", "up", "down"}


class ManualControl:
    def __init__(self, manager):
        self.manager = manager
        self._supported = set()
        self._leases = {}
        self._pending = {}

    def set_supported(self, computer_id, websocket, supported):
        if self.manager.get_connection(computer_id) is websocket:
            if supported:
                self._supported.add(computer_id)
            else:
                self._supported.discard(computer_id)

    def supported(self, computer_id):
        return computer_id in self._supported

    def active(self, computer_id):
        lease = self._leases.get(computer_id)
        if lease and (
            lease[3] <= monotonic()
            or lease[0] is not self.manager.get_connection(computer_id)
        ):
            self._leases.pop(computer_id, None)
            lease = None
        return lease is not None

    def _require_lease(self, computer_id, user_id, session_id):
        lease = self._leases.get(computer_id) if self.active(computer_id) else None
        if (
            lease is None
            or lease[1] != user_id
            or not compare_digest(lease[2], session_id)
        ):
            raise HTTPException(
                409, "Manual control session expired or belongs to another controller"
            )
        return lease

    def _renew_lease(self, computer_id, websocket, user_id, token):
        lease = (websocket, user_id, token, monotonic() + LEASE_SECONDS)
        self._leases[computer_id] = lease
        return lease, int((time() + LEASE_SECONDS) * 1000)

    def renew_for_scan(self, computer_id, user_id, session_id):
        websocket, _, token, _ = self._require_lease(computer_id, user_id, session_id)
        _, expires_at_ms = self._renew_lease(computer_id, websocket, user_id, token)
        return expires_at_ms

    def cancel(self, computer_id):
        self._supported.discard(computer_id)
        self._leases.pop(computer_id, None)
        pending = self._pending.pop(computer_id, None)
        if pending and not pending[2].done():
            pending[2].set_result(None)

    def accepts(self, computer_id, websocket, result):
        pending = self._pending.get(computer_id)
        return bool(
            pending
            and pending[0] is websocket
            and self.manager.get_connection(computer_id) is websocket
            and pending[1] == result.request_id
            and not pending[2].done()
        )

    def acknowledge(self, computer_id, websocket, result):
        pending = self._pending.get(computer_id)
        if self.accepts(computer_id, websocket, result):
            pending[2].set_result(result)

    def reject(self, computer_id, websocket, result, error):
        pending = self._pending.get(computer_id)
        if self.accepts(computer_id, websocket, result):
            pending[2].set_exception(error)

    async def request(self, computer_id, user_id, request):
        websocket = self.manager.get_connection(computer_id)
        if websocket is None:
            raise HTTPException(409, "Turtle offline; movement is not queued")
        if not self.supported(computer_id):
            raise HTTPException(
                409, "Update the turtle controller to enable manual control"
            )
        if self.manager.stationary_scan.active(computer_id):
            raise HTTPException(409, "Wait for the stationary Geo Scanner request to finish")
        if self.manager.terminal.active(computer_id):
            raise HTTPException(409, "Wait for the terminal command to finish")
        if request.action == "begin":
            if self.active(computer_id):
                raise HTTPException(409, "This turtle already has a manual controller")
            if self.manager.program_info(computer_id)["program_status"] != "idle":
                raise HTTPException(
                    409, "Wait for the turtle to finish its current action"
                )
            token = uuid4().hex
        else:
            token = self._require_lease(computer_id, user_id, request.session_id)[2]
        if computer_id in self._pending or computer_id in self.manager._program_pending:
            raise HTTPException(
                409, "A turtle action is still awaiting acknowledgement"
            )
        lease, lease_expires_at_ms = self._renew_lease(
            computer_id, websocket, user_id, token
        )
        request_id = uuid4().hex
        future = asyncio.get_running_loop().create_future()
        pending = (websocket, request_id, future, request.action)
        self._pending[computer_id] = pending
        try:
            await asyncio.wait_for(
                websocket.send_json(
                    {
                        "message": "manual_control",
                        "data": {
                            "request_id": request_id,
                            "session_id": token,
                            "action": request.action,
                            **(
                                {"position": request.position.model_dump()}
                                if request.action == "calibrate"
                                else {}
                            ),
                            "expires_at_ms": int(
                                (
                                    time()
                                    + (
                                        2
                                        if request.action in MOVEMENTS
                                        else ACK_SECONDS
                                    )
                                )
                                * 1000
                            ),
                            "lease_expires_at_ms": lease_expires_at_ms,
                        },
                    }
                ),
                timeout=2,
            )
            result = await asyncio.wait_for(future, timeout=ACK_SECONDS)
            if (
                result is None
                or self.manager.get_connection(computer_id) is not websocket
                or self._leases.get(computer_id) is not lease
            ):
                raise HTTPException(503, "Connection changed; manual control ended")
            expected = (
                {"ready"}
                if request.action == "begin"
                else {"released"}
                if request.action == "end"
                else {"ok", "blocked"}
                if request.action in MOVEMENTS
                else {"ok"}
            )
            if result.status not in expected:
                if request.action == "begin" and self._leases.get(computer_id) is lease:
                    self._leases.pop(computer_id, None)
                raise HTTPException(
                    409,
                    {
                        "busy": "Turtle is still busy",
                        "expired": "Manual action expired",
                        "unsupported": "Update the turtle controller",
                    }.get(result.status, "Manual action was rejected"),
                )
            if request.action == "end":
                self._leases.pop(computer_id, None)
            return {
                "status": result.status,
                "detail": result.detail,
                "session_id": token,
                "position": result.position.model_dump() if result.position else None,
                "observations": [row.model_dump() for row in result.observations],
            }
        except (TimeoutError, OSError, RuntimeError, WebSocketDisconnect) as error:
            raise HTTPException(
                504,
                "Manual action unconfirmed; outcome unknown. Movement was not retried",
            ) from error
        finally:
            if self._pending.get(computer_id) is pending:
                self._pending.pop(computer_id, None)
            if not future.done():
                future.cancel()
