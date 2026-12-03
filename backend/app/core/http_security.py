"""Bound incoming JSON bodies before parsing and keep sensitive responses private."""

import asyncio
import re
from starlette.responses import JSONResponse

from app.schemas.filesystem import FILE_LIMIT

FILE_EDIT_ROUTE = re.compile(r"/api/v1/computers/[0-9]+/file/edit/?")
# Saving sends the old and new text. JSON may spend six bytes escaping one byte.
FILE_EDIT_BODY_LIMIT = 2 * FILE_LIMIT * 6 + 4096


class RequestBodyLimit:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] not in ("POST", "PUT", "PATCH"):
            return await self.app(scope, receive, send)
        file_edit = scope["method"] == "POST" and FILE_EDIT_ROUTE.fullmatch(
            scope["path"]
        )
        limit = FILE_EDIT_BODY_LIMIT if file_edit else 16384
        body = bytearray()
        try:
            async with asyncio.timeout(10):
                while True:
                    event = await receive()
                    if event["type"] == "http.disconnect":
                        return
                    chunk = event.get("body", b"")
                    if len(body) + len(chunk) > limit:
                        detail = (
                            "File edit request is too large"
                            if file_edit
                            else "Request exceeds 16 KiB"
                        )
                        return await JSONResponse({"detail": detail}, status_code=413)(
                            scope, receive, send
                        )
                    body.extend(chunk)
                    if not event.get("more_body", False):
                        break
        except TimeoutError:
            return await JSONResponse(
                {"detail": "Request body timed out"}, status_code=408
            )(scope, receive, send)
        delivered = False

        async def bounded_receive():
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return await receive()

        await self.app(scope, bounded_receive, send)
