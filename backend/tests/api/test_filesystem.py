import asyncio
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.models.auth import Organisation, User
from app.schemas.filesystem import DirectoryQuery, DirectoryResult
from app.websockets.manager import ComputerConnectionManager, computer_manager
from tests.auth_helpers import Computer, device_connect
from tests.conftest import TEST_HASH, TEST_PASSWORD

URL = "/api/v1/computers/77/directory?world_id=1&dimension=minecraft:overworld"


def register(socket, supported=True, readable=False, editable=False):
    socket.send_json(
        {
            "message": "register",
            "data": {
                "x": 77,
                "y": 63,
                "z": 0,
                "direction": "north",
                **({"filesystem": 1} if supported else {}),
                **({"file_read": 1} if readable else {}),
                **({"file_edit": 1} if editable else {}),
            },
        }
    )
    return socket.receive_json()


def test_live_directory_pages_are_private_and_names_only(client):
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as pool:
        assert register(socket)["data"]["filesystem"] is True
        for path, offset, entries, next_offset in [
            ("/", 0, [{"name": "controller", "directory": True}], 1),
            ("/", 1, [{"name": "startup.lua", "directory": False}], None),
            ("/controller", 0, [], None),
        ]:
            request = pool.submit(
                client.post, URL, json={"path": path, "offset": offset}
            )
            command = socket.receive_json()
            assert command["message"] == "directory_list"
            assert command["data"]["path"] == path
            assert command["data"]["offset"] == offset
            assert not request.done()
            socket.send_json(
                {
                    "message": "directory_result",
                    "data": {
                        "request_id": command["data"]["request_id"],
                        "path": path,
                        "offset": offset,
                        "status": "ok",
                        "entries": entries,
                        "next_offset": next_offset,
                    },
                }
            )
            response = request.result(timeout=3)
            assert response.status_code == 200, response.text
            assert response.json()["entries"] == entries
    assert 77 not in computer_manager._directory_pending
    assert not computer_manager.filesystem_info(77)["filesystem"]


@pytest.mark.parametrize(
    "body",
    [
        {"path": "../credentials.json"},
        {"path": "/foo/../bar"},
        {"path": "/foo//bar"},
        {"path": "/foo/"},
        {"path": "/foo\\bar"},
        {"path": "/foo\nbar"},
        {"path": "/" + "x" * 513},
        {"offset": -1},
        {"offset": True},
        {"offset": 10001},
        {"code": "fs.delete('/')"},
    ],
)
def test_invalid_requests(client, body):
    assert client.post(URL, json=body).status_code == 422


def test_offline_legacy_scope_and_csrf(client, session):
    session.add(Computer(id=77, type="turtle", x=77, y=63, z=0))
    session.commit()
    assert client.post(URL, json={}).status_code == 409
    with device_connect(client, 77) as socket:
        assert register(socket, False)["data"]["filesystem"] is False
        response = client.post(URL, json={})
        assert response.status_code == 409 and "Update" in response.text
        assert (
            client.post(URL.replace("overworld", "the_nether"), json={}).status_code
            == 404
        )
        client.headers["X-CSRF-Token"] = "invalid"
        assert client.post(URL, json={}).status_code == 403


@pytest.mark.parametrize(
    "endpoint, body",
    [
        ("directory", {}),
        ("file", {"path": "/main.lua"}),
        ("file/edit", {"action": "create_file", "path": "/", "name": "new.lua"}),
    ],
)
def test_shared_control_does_not_grant_filesystem_access(
    client, session, endpoint, body
):
    with device_connect(client, 77) as socket:
        register(socket)
        session.add(
            User(
                id=2,
                org_id=1,
                username="member",
                password_hash=TEST_HASH,
                role="member",
            )
        )
        org = session.get(Organisation, 1)
        org.share_turtles = org.share_control = True
        session.add(org)
        session.commit()
        assert (
            client.post(
                "/api/v1/auth/login",
                json={
                    "username": "member",
                    "password": TEST_PASSWORD,
                },
            ).status_code
            == 200
        )
        client.headers["X-CSRF-Token"] = client.cookies["cc_csrf"]
        response = client.post(
            URL.replace("/directory?", "/" + endpoint + "?"), json=body
        )
        assert response.status_code == 403 and "owner" in response.text


def test_login_required(anonymous_client):
    assert anonymous_client.post(URL, json={}).status_code == 401


def test_file_edits_use_live_capability_and_bounded_save_frames(client):
    url = URL.replace("/directory?", "/file/edit?")
    previous = "é" * 32768
    content = "☃" * 21000
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as workers:
        register(socket, readable=True)
        create = {"action": "create_file", "path": "/", "name": "new.lua"}
        assert client.post(url, json=create).status_code == 409
        register(socket, readable=True, editable=True)
        request = workers.submit(client.post, url, json=create)
        command = socket.receive_json()
        assert command["message"] == "file_edit"
        assert {key: command["data"][key] for key in create} == create
        socket.send_json(
            {
                "message": "file_edit_result",
                "data": {"request_id": command["data"]["request_id"], "status": "ok"},
            }
        )
        assert request.result(timeout=6).status_code == 204

        request = workers.submit(
            client.post,
            url,
            json={
                "action": "save",
                "path": "/new.lua",
                "content": content,
                "previous": previous,
            },
        )
        frames = []
        for offset in range(0, 65536, 2048):
            packet = socket.receive_json()
            assert packet["message"] == "file_edit"
            frame = packet["data"]
            assert frame["offset"] == offset and frame["path"] == "/new.lua"
            assert len(frame["content"]) <= 4096 and len(frame["previous"]) <= 4096
            assert frame["final"] is (offset == 65536 - 2048)
            frames.append(frame)
        request_id = frames[0]["request_id"]
        assert all(frame["request_id"] == request_id for frame in frames)
        assert (
            b"".join(bytes.fromhex(f["previous"]) for f in frames).decode() == previous
        )
        assert b"".join(bytes.fromhex(f["content"]) for f in frames).decode() == content
        socket.send_json(
            {
                "message": "file_edit_result",
                "data": {"request_id": request_id, "status": "conflict"},
            }
        )
        response = request.result(timeout=6)
        assert response.status_code == 409 and "since it was opened" in response.text
        request = workers.submit(
            client.post, url, json={"action": "delete", "path": "/new.lua"}
        )
        command = socket.receive_json()
        assert command["message"] == "file_edit"
        assert command["data"]["action"] == "delete"
        assert command["data"]["path"] == "/new.lua" and "name" not in command["data"]
        socket.send_json(
            {
                "message": "file_edit_result",
                "data": {"request_id": command["data"]["request_id"], "status": "ok"},
            }
        )
        assert request.result(timeout=6).status_code == 204


@pytest.mark.parametrize(
    ("edit", "status"),
    [
        ({"action": "create_file", "path": "/", "name": "dir/file"}, 422),
        ({"action": "create_file", "path": "/", "name": "main.lua "}, 422),
        ({"action": "create_file", "path": "/", "name": "credent?ials.json"}, 422),
        ({"action": "create_file", "path": "/disk", "name": "CREDENTIALS.json"}, 403),
        ({"action": "rename", "path": "/controller", "name": "other"}, 403),
        ({"action": "rename", "path": "/notes.lua", "name": "MAIN.LUA"}, 403),
        ({"action": "delete", "path": "/"}, 422),
        ({"action": "delete", "path": "/startup.lua"}, 403),
        (
            {"action": "save", "path": "/a", "content": "💾" * 16385, "previous": ""},
            422,
        ),
    ],
)
def test_file_edits_reject_invalid_or_protected_paths(client, edit, status):
    with device_connect(client, 77) as socket:
        register(socket, editable=True)
        response = client.post(URL.replace("/directory?", "/file/edit?"), json=edit)
        assert response.status_code == status


@pytest.mark.parametrize(
    "change",
    [
        {"entries": [{"name": "../secret", "directory": False}]},
        {"entries": [{"name": "secret", "directory": False, "content": "secret"}]},
        {"entries": [{"name": "x", "directory": False}] * 17},
        {"path": "/../secret"},
    ],
)
def test_bad_results_are_rejected(change):
    with pytest.raises(ValidationError):
        DirectoryResult.model_validate(
            {"request_id": "a" * 32, "path": "/", "status": "ok", **change}
        )


def test_fencing_disconnect_and_inconsistent_results(monkeypatch):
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
        manager.set_filesystem(1, first, True)
        request = asyncio.create_task(manager.request_directory(1, DirectoryQuery()))
        command = (await first.messages.get())["data"]
        result = DirectoryResult(request_id=command["request_id"], status="ok")
        manager.acknowledge_directory(1, other, result)
        manager.acknowledge_directory(
            1, first, result.model_copy(update={"request_id": "0" * 32})
        )
        assert not manager._directory_pending[1][2].done()
        with pytest.raises(HTTPException) as busy:
            await manager.request_directory(1, DirectoryQuery())
        assert busy.value.status_code == 409
        await manager.connect(1, other)
        with pytest.raises(HTTPException) as changed:
            await request
        assert changed.value.status_code == 503
        assert not manager.filesystem_info(1)["filesystem"]
        manager.set_filesystem(1, first, True)
        assert not manager.filesystem_info(1)["filesystem"]
        manager.set_filesystem(1, other, True)
        assert not await manager.disconnect(1, first)
        request = asyncio.create_task(manager.request_directory(1, DirectoryQuery()))
        command = (await other.messages.get())["data"]
        manager.acknowledge_directory(
            1,
            other,
            DirectoryResult(
                request_id=command["request_id"], status="ok", path="/wrong"
            ),
        )
        with pytest.raises(HTTPException) as mismatch:
            await request
        assert mismatch.value.status_code == 502
        monkeypatch.setattr("app.websockets.manager.DIRECTORY_ACK_SECONDS", 0.01)
        with pytest.raises(HTTPException) as timeout:
            await manager.request_directory(1, DirectoryQuery())
        assert timeout.value.status_code == 504
        assert not manager._directory_pending
        await other.messages.get()
        monkeypatch.setattr("app.websockets.manager.DIRECTORY_ACK_SECONDS", 5)
        request = asyncio.create_task(manager.request_directory(1, DirectoryQuery()))
        await other.messages.get()
        await manager.disconnect(1, other)
        with pytest.raises(HTTPException) as disconnected:
            await request
        assert disconnected.value.status_code == 503
        assert not manager._directory_pending

    asyncio.run(scenario())
