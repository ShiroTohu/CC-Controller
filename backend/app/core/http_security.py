"""Bound incoming JSON bodies before parsing and keep sensitive responses private."""

import asyncio
import re
from starlette.responses import JSONResponse

from app.schemas.filesystem import FILE_LIMIT

FILE_EDIT_ROUTE = re.compile(r"/api/v1/computers/[0-9]+/file/edit/?")
# Saving sends the old and new text. JSON may spend six bytes escaping one byte.
FILE_EDIT_BODY_LIMIT = 2 * FILE_LIMIT * 6 + 4096
MINING_SELECTION_ROUTE = re.compile(
    r"/api/v1/mining/(?:search(?:/scan)?|quarry/(?:entry|jobs)|access-preview|jobs)/?"
)
# A compact Mine confirmation is the largest selection request: 16,384 runs,
# 32 lists of up to 256 100-byte IDs, plus Paint, Keep and an access corridor.
MINING_SELECTION_BODY_LIMIT = 2 * 1024 * 1024
# Custom Pathfinding shapes can still send up to 16,384 exact runs.
EXPLORATION_REGION_BODY_LIMIT = 2 * 1024 * 1024
EXPLORATION_REGION_ROUTES = {
    "POST": re.compile(r"/api/v1/exploration/jobs/?"),
    "PATCH": re.compile(r"/api/v1/exploration/jobs/[0-9]+/?"),
    "PUT": re.compile(r"/api/v1/exploration/[0-9]+/region/?"),
}


class RequestBodyLimit:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] not in ("POST", "PUT", "PATCH"):
            return await self.app(scope, receive, send)
        path = scope["path"]
        if scope["method"] == "POST" and FILE_EDIT_ROUTE.fullmatch(path):
            limit, detail = FILE_EDIT_BODY_LIMIT, "File edit request is too large"
        elif scope["method"] == "POST" and MINING_SELECTION_ROUTE.fullmatch(path):
            limit, detail = (
                MINING_SELECTION_BODY_LIMIT,
                "Mining selection request exceeds 2 MiB",
            )
        elif EXPLORATION_REGION_ROUTES[scope["method"]].fullmatch(path):
            limit, detail = (
                EXPLORATION_REGION_BODY_LIMIT,
                "Exploration region request exceeds 2 MiB",
            )
        else:
            limit, detail = 16384, "Request exceeds 16 KiB"
        body = bytearray()
        try:
            async with asyncio.timeout(10):
                while True:
                    event = await receive()
                    if event["type"] == "http.disconnect":
                        return
                    chunk = event.get("body", b"")
                    if len(body) + len(chunk) > limit:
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
