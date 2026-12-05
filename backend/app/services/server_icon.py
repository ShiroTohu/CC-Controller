"""Bounded Java status queries. Connect only to validated, pinned public IPs."""

import asyncio
import base64
import ipaddress
import json
import re
import socket
import struct
from collections import OrderedDict
from time import monotonic

cache = OrderedDict()
gate = asyncio.Semaphore(4)


def address(value: str):
    value = value.strip()
    if not value:
        return "", 25565
    match = re.fullmatch(r"([a-zA-Z0-9.-]+)(?::([0-9]{1,5}))?", value)
    if not match or len(match[1]) > 253:
        raise ValueError("Use a server hostname with an optional port.")
    port = int(match[2] or 25565)
    if not 1 <= port <= 65535:
        raise ValueError("Port must be between 1 and 65535.")
    return match[1], port


def varint(value):
    result = bytearray()
    while True:
        part = value & 127
        value >>= 7
        result.append(part | (128 if value else 0))
        if not value:
            return bytes(result)


async def integer(reader):
    result = 0
    for shift in range(0, 35, 7):
        part = (await reader.readexactly(1))[0]
        result |= (part & 127) << shift
        if not part & 128:
            return result
    raise ValueError("Invalid status integer")


async def query(value):
    host, port = address(value)
    if not host:
        return None
    records = await asyncio.get_running_loop().getaddrinfo(
        host, port, type=socket.SOCK_STREAM
    )
    if not records or any(
        not ipaddress.ip_address(row[4][0]).is_global
        or ipaddress.ip_address(row[4][0]).is_multicast
        for row in records
    ):
        return None
    reader, writer = await asyncio.open_connection(records[0][4][0], port, limit=131072)
    try:
        encoded = host.encode("ascii")
        handshake = (
            b"\x00"
            + varint(767)
            + varint(len(encoded))
            + encoded
            + struct.pack(">H", port)
            + b"\x01"
        )
        writer.write(varint(len(handshake)) + handshake + b"\x01\x00")
        await writer.drain()
        size = await integer(reader)
        if not 3 <= size <= 131072:
            return None
        packet = asyncio.StreamReader()
        packet.feed_data(await reader.readexactly(size))
        packet.feed_eof()
        if await integer(packet) != 0:
            return None
        length = await integer(packet)
        if not 0 < length <= size:
            return None
        status = json.loads(await packet.readexactly(length))
        if not isinstance(status, dict):
            return None
        icon = status.get("favicon", "")
        prefix = "data:image/png;base64,"
        if not isinstance(icon, str) or not icon.startswith(prefix):
            return None
        data = base64.b64decode(icon[len(prefix) :], validate=True)
        # Only the standard 64x64 PNG server icon is accepted.
        if (
            len(data) > 32768
            or len(data) < 24
            or data[:8] != b"\x89PNG\r\n\x1a\n"
            or data[12:16] != b"IHDR"
            or struct.unpack(">II", data[16:24]) != (64, 64)
        ):
            return None
        return prefix + base64.b64encode(data).decode("ascii")
    finally:
        writer.close()
        await writer.wait_closed()


async def server_icon(value):
    async with gate:
        existing = cache.get(value)
        if existing and existing[0] > monotonic():
            return existing[1]
        try:
            async with asyncio.timeout(3):
                icon = await query(value)
        except (
            OSError,
            ValueError,
            EOFError,
            asyncio.TimeoutError,
            asyncio.IncompleteReadError,
        ):
            icon = None
        cache[value] = (monotonic() + 300, icon)
        while len(cache) > 256:
            cache.popitem(last=False)
        return icon
