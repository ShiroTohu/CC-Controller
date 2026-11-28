import asyncio
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import HTTPException

from app.schemas.filesystem import FileChunk
from app.websockets.manager import ComputerConnectionManager
from tests.api.test_filesystem import URL, register
from tests.auth_helpers import device_connect

FILE_URL = URL.replace("/directory?", "/file?")


@pytest.mark.parametrize(
    "content",
    [b"", b'print("hello")\n', ("-- sea \u6d77\n" * 1000).encode(), b"x" * 65536],
)
def test_open_file_assembles_ordered_chunks(client, content):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        assert register(socket, readable=True)["data"]["file_read"] is True
        request = pool.submit(client.post, FILE_URL, json={"path": "/main.lua"})
        command = socket.receive_json()
        assert command["message"] == "file_read"
        assert command["data"]["path"] == "/main.lua"
        for offset in range(0, max(1, len(content)), 4096):
            socket.send_json(
                {
                    "message": "file_result",
                    "data": {
                        "request_id": command["data"]["request_id"],
                        "path": "/main.lua",
                        "status": "ok",
                        "offset": offset,
                        "size": len(content),
                        "data_hex": content[offset : offset + 4096].hex(),
                    },
                }
            )
        response = request.result(timeout=3)
        assert response.status_code == 200, response.text
        assert response.json() == {"path": "/main.lua", "content": content.decode()}
        assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("path", ["/credentials.json", "/disk/CREDENTIALS.JSON"])
def test_credentials_are_never_requested(client, path):
    with device_connect(client, 77) as socket:
        register(socket, readable=True)
        response = client.post(FILE_URL, json={"path": path})
        assert response.status_code == 403 and "credentials" in response.text


def test_old_controller_requires_upgrade(client):
    with device_connect(client, 77) as socket:
        register(socket)
        response = client.post(FILE_URL, json={"path": "/main.lua"})
        assert response.status_code == 409 and "Update" in response.text


def test_scope_and_csrf_are_required(client):
    with device_connect(client, 77) as socket:
        register(socket, readable=True)
        assert (
            client.post(
                FILE_URL.replace("overworld", "the_nether"), json={"path": "/main.lua"}
            ).status_code
            == 404
        )
        client.headers["X-CSRF-Token"] = "wrong"
        assert client.post(FILE_URL, json={"path": "/main.lua"}).status_code == 403


@pytest.mark.parametrize("content", [b"\x00binary", b"\xffbad"])
def test_binary_files_do_not_open(client, content):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        register(socket, readable=True)
        request = pool.submit(client.post, FILE_URL, json={"path": "/binary"})
        command = socket.receive_json()["data"]
        socket.send_json(
            {
                "message": "file_result",
                "data": {
                    "request_id": command["request_id"],
                    "path": "/binary",
                    "status": "ok",
                    "size": len(content),
                    "data_hex": content.hex(),
                },
            }
        )
        assert request.result(timeout=3).status_code == 422


def test_read_requires_login(anonymous_client):
    assert (
        anonymous_client.post(FILE_URL, json={"path": "/main.lua"}).status_code == 401
    )


def test_read_requires_canonical_paths(client):
    assert (
        client.post(FILE_URL, json={"path": "/../credentials.json"}).status_code == 422
    )
    assert client.post(FILE_URL, json={"path": "/a", "write": "bad"}).status_code == 422


@pytest.mark.parametrize(
    "change",
    [
        {"path": "/other"},
        {"offset": 1},
        {"size": 0, "data_hex": "61"},
        {"size": 1, "data_hex": ""},
    ],
)
def test_inconsistent_chunks_fail_without_exposing_contents(client, change):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        register(socket, readable=True)
        request = pool.submit(client.post, FILE_URL, json={"path": "/main.lua"})
        command = socket.receive_json()["data"]
        socket.send_json(
            {
                "message": "file_result",
                "data": {
                    "request_id": command["request_id"],
                    "path": "/main.lua",
                    "status": "ok",
                    "size": 1,
                    "data_hex": "61",
                    **change,
                },
            }
        )
        assert request.result(timeout=3).status_code == 502


def test_file_read_fencing_timeout_and_disconnect(monkeypatch):
    async def scenario():
        manager = ComputerConnectionManager()

        class Socket:
            def __init__(self):
                self.messages = asyncio.Queue()

            async def accept(self):
                pass

            async def send_json(self, message):
                await self.messages.put(message)

        first, other = Socket(), Socket()
        await manager.connect(1, first)
        manager.set_file_read(1, first, True)
        task = asyncio.create_task(manager.request_file(1, "/main.lua"))
        command = (await first.messages.get())["data"]
        chunk = FileChunk(
            request_id=command["request_id"], path="/main.lua", status="ok"
        )
        manager.acknowledge_file(1, other, chunk)
        manager.acknowledge_file(
            1, first, chunk.model_copy(update={"request_id": "0" * 32})
        )
        assert not manager._file_pending[1][2].done()
        with pytest.raises(HTTPException) as busy:
            await manager.request_file(1, "/main.lua")
        assert busy.value.status_code == 409
        await manager.connect(1, other)
        with pytest.raises(HTTPException) as changed:
            await task
        assert changed.value.status_code == 503
        assert not manager.filesystem_info(1)["file_read"]
        manager.set_file_read(1, other, True)
        monkeypatch.setattr("app.websockets.manager.DIRECTORY_ACK_SECONDS", 0.01)
        with pytest.raises(HTTPException) as timeout:
            await manager.request_file(1, "/main.lua")
        assert timeout.value.status_code == 504
        assert not manager._file_pending
        monkeypatch.setattr("app.websockets.manager.DIRECTORY_ACK_SECONDS", 5)
        await other.messages.get()
        task = asyncio.create_task(manager.request_file(1, "/main.lua"))
        await other.messages.get()
        await manager.disconnect(1, other)
        with pytest.raises(HTTPException) as disconnected:
            await task
        assert disconnected.value.status_code == 503
        assert not manager._file_pending

    asyncio.run(scenario())
