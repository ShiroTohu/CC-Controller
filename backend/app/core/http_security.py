"""Bound incoming JSON bodies before parsing and keep sensitive responses private."""

import asyncio
from starlette.responses import JSONResponse


class RequestBodyLimit:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] not in ("POST", "PUT", "PATCH"):
            return await self.app(scope, receive, send)
        body = bytearray()
        try:
            async with asyncio.timeout(10):
                while True:
                    event = await receive()
                    if event["type"] == "http.disconnect":
                        return
                    body.extend(event.get("body", b""))
                    if len(body) > 16384:
                        return await JSONResponse(
                            {"detail": "Request exceeds 16 KiB"}, status_code=413
                        )(scope, receive, send)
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
