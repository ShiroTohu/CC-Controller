import asyncio
import base64
import json
import socket
import struct

import pytest
from app.services import server_icon as service


def test_address_validation():
    assert service.address(" play.example.com:25566 ") == ("play.example.com", 25566)
    for value in [
        "http://example.com",
        "example.com:0",
        "example.com:65536",
        "example.com/path",
        "user@example.com",
    ]:
        with pytest.raises(ValueError):
            service.address(value)


def test_world_server_migration_preserves_existing_worlds():
    from sqlalchemy import create_engine, text
    from app.core.migrations import migrate_world_server

    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TABLE world (id INTEGER PRIMARY KEY, org_id INTEGER, name VARCHAR(120))"
            )
        )
        connection.execute(text("INSERT INTO world VALUES (7, 1, 'Existing map')"))
    migrate_world_server(engine)
    migrate_world_server(engine)
    with engine.connect() as connection:
        assert tuple(connection.execute(text("SELECT * FROM world")).one()) == (
            7,
            1,
            "Existing map",
            "",
        )


def test_queries_pin_public_dns_and_validate_icons(monkeypatch):
    async def run():
        loop = asyncio.get_running_loop()

        async def resolve(*args, **kwargs):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 25565))]

        monkeypatch.setattr(loop, "getaddrinfo", resolve)

        async def forbidden(*args, **kwargs):
            raise AssertionError("Private IP must not be contacted")

        monkeypatch.setattr(asyncio, "open_connection", forbidden)
        assert await service.query("example.com") is None

        async def public(*args, **kwargs):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("8.8.8.8", 25565))]

        monkeypatch.setattr(loop, "getaddrinfo", public)
        data = (
            b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\x0dIHDR" + struct.pack(">II", 64, 64)
        )
        icon = "data:image/png;base64," + base64.b64encode(data).decode()
        body = json.dumps({"favicon": icon}).encode()
        packet = b"\x00" + service.varint(len(body)) + body

        class Writer:
            def write(self, value):
                pass

            async def drain(self):
                pass

            def close(self):
                pass

            async def wait_closed(self):
                pass

        async def connect(host, port, **kwargs):
            assert host == "8.8.8.8" and port == 25565
            reader = asyncio.StreamReader()
            reader.feed_data(service.varint(len(packet)) + packet)
            reader.feed_eof()
            return reader, Writer()

        monkeypatch.setattr(asyncio, "open_connection", connect)
        assert await service.query("example.com") == icon

    asyncio.run(run())
