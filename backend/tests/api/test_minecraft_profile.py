import base64
from io import BytesIO
import json

import httpx
from PIL import Image
import pytest

from app.core.database import create_db_and_tables
from app.models.auth import User
from app.models.minecraft_profile import MinecraftProfile
from app.services import minecraft_skin
from tests.conftest import TEST_HASH, TEST_PASSWORD

URL = "/api/v1/auth/minecraft-profile"
UUID = "0123456789abcdef0123456789abcdef"
TEXTURE = "https://textures.minecraft.net/texture/" + "a" * 64


def png(size=(64, 64)):
    image = Image.new("RGBA", size, (12, 34, 56, 255))
    output = BytesIO()
    image.save(output, "PNG")
    return output.getvalue()


def corrupt_png():
    data = bytearray(png())
    data[data.index(b"IDAT") + 4] ^= 1
    return bytes(data)


@pytest.fixture
def mojang(monkeypatch):
    state = {
        "calls": [],
        "name": "TestPlayer",
        "texture": TEXTURE,
        "png": png(),
        "status": 200,
    }
    real_client = httpx.AsyncClient

    def handler(request):
        state["calls"].append(str(request.url))
        if state.get("offline"):
            raise httpx.ConnectError("Test offline", request=request)
        if state["status"] != 200:
            return httpx.Response(state["status"])
        if request.url.host == "api.minecraftservices.com":
            return httpx.Response(200, json={"id": UUID, "name": state["name"]})
        if request.url.host == "sessionserver.mojang.com":
            if "profile_response" in state:
                return httpx.Response(200, content=state["profile_response"])
            value = {"profileId": state.get("profile_id", UUID), "textures": {}}
            if state["texture"] is not None:
                value["textures"]["SKIN"] = {"url": state["texture"]}
            return httpx.Response(
                200,
                json={
                    "id": UUID,
                    "name": state["name"],
                    "properties": [
                        {
                            "name": "textures",
                            "value": base64.b64encode(
                                json.dumps(value).encode()
                            ).decode(),
                        }
                    ],
                },
            )
        assert request.url.host == "textures.minecraft.net", (
            "Must never fetch arbitrary hosts"
        )
        return httpx.Response(
            200, content=state["png"], headers={"Content-Type": "image/png"}
        )

    monkeypatch.setattr(
        minecraft_skin.httpx,
        "AsyncClient",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )
    return state


def login(client, name):
    assert (
        client.post(
            "/api/v1/auth/login", json={"username": name, "password": TEST_PASSWORD}
        ).status_code
        == 200
    )
    client.headers["X-CSRF-Token"] = client.cookies["cc_csrf"]


def test_default_profile_never_contacts_mojang(client, mojang):
    response = client.get(URL)
    assert response.json() == {
        "uuid": None,
        "username": None,
        "show_hat": True,
        "has_skin": False,
        "skin_version": None,
        "updated_at": None,
    }
    assert "no-store" in response.headers["Cache-Control"]
    assert client.get(URL + "/skin").status_code == 404
    assert mojang["calls"] == []


def test_manual_update_caches_sanitized_png_and_reads_never_refetch(
    client, session, mojang
):
    response = client.put(URL, json={"identity": "TestPlayer"})
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["uuid"] == UUID and data["username"] == "TestPlayer"
    assert data["has_skin"] and data["skin_version"]
    assert "skin_png" not in data
    stored = session.get(MinecraftProfile, 1).skin_png
    assert Image.open(BytesIO(stored)).size == (64, 64)
    for _ in range(2):
        assert client.get(URL).json() == data
        image = client.get(URL + "/skin?v=anything")
        assert image.content == stored
        assert image.headers["Content-Type"] == "image/png"
        assert image.headers["X-Content-Type-Options"] == "nosniff"
        assert "no-store" in image.headers["Cache-Control"]
    assert len(mojang["calls"]) == 3
    create_db_and_tables()
    create_db_and_tables()
    login(client, "admin")
    assert client.get(URL + "/skin").content == stored


def test_refresh_uses_uuid_even_when_old_username_changes(client, mojang):
    first = client.put(URL, json={"identity": "TestPlayer"}).json()
    mojang["name"] = "NewPlayerName"
    second = client.put(URL, json={"identity": "testplayer"})
    assert second.status_code == 200
    assert second.json()["username"] == "NewPlayerName"
    assert second.json()["uuid"] == first["uuid"]
    assert second.json()["skin_version"] != first["skin_version"]
    assert sum("api.minecraftservices.com/" in url for url in mojang["calls"]) == 1


def test_uuid_input_skips_username_lookup_and_legacy_png_is_normalized(client, mojang):
    mojang["png"] = png((64, 32))
    response = client.put(
        URL, json={"identity": "01234567-89ab-cdef-0123-456789abcdef"}
    )
    assert response.status_code == 200, response.text
    assert len(mojang["calls"]) == 2
    image = Image.open(BytesIO(client.get(URL + "/skin").content))
    assert image.size == (64, 64)
    assert image.getpixel((8, 8)) == (12, 34, 56, 255)
    assert image.getpixel((8, 48)) == (0, 0, 0, 0)


def test_hat_and_reset_are_private_persisted_and_do_not_fetch_skins(client, mojang):
    assert client.patch(URL, json={"show_hat": False}).json()["show_hat"] is False
    assert mojang["calls"] == []
    assert client.put(URL, json={"identity": UUID}).json()["show_hat"] is False
    count = len(mojang["calls"])
    assert client.patch(URL, json={"show_hat": True}).json()["show_hat"] is True
    reset = client.delete(URL).json()
    assert (
        reset["uuid"] is None
        and reset["has_skin"] is False
        and reset["show_hat"] is True
    )
    assert client.get(URL + "/skin").status_code == 404
    assert len(mojang["calls"]) == count


def test_failed_manual_update_preserves_cached_identity_and_image(client, mojang):
    before = client.put(URL, json={"identity": UUID}).json()
    image = client.get(URL + "/skin").content
    mojang["offline"] = True
    assert client.put(URL, json={"identity": UUID}).status_code == 502
    assert client.get(URL).json() == before
    assert client.get(URL + "/skin").content == image


def test_profiles_are_account_private_even_to_admins(client, session, mojang):
    first = client.put(URL, json={"identity": UUID}).json()
    session.add(
        User(id=2, org_id=1, username="member", password_hash=TEST_HASH, role="member")
    )
    session.commit()
    login(client, "member")
    assert client.get(URL + "?user_id=1").json()["uuid"] is None
    assert client.get(URL + "/skin?user_id=1").status_code == 404
    assert client.patch(URL, json={"show_hat": False}).status_code == 200
    assert client.put(URL, json={"identity": UUID, "user_id": 1}).status_code == 422
    login(client, "admin")
    assert client.get(URL).json() == first


@pytest.mark.parametrize(
    "identity",
    [
        "",
        "   ",
        "../secrets",
        "https://example.com/skin.png",
        "name with spaces",
        "x" * 17,
        "x" * 65,
        123,
    ],
)
def test_identity_validation_happens_before_network_access(client, mojang, identity):
    assert client.put(URL, json={"identity": identity}).status_code == 422
    assert mojang["calls"] == []


@pytest.mark.parametrize(
    "method,body",
    [("put", {"identity": UUID}), ("patch", {"show_hat": False}), ("delete", None)],
)
def test_mutations_require_csrf(client, mojang, method, body):
    client.headers["X-CSRF-Token"] = "wrong"
    kwargs = {} if body is None else {"json": body}
    assert getattr(client, method)(URL, **kwargs).status_code == 403
    assert mojang["calls"] == []


def test_anonymous_requests_are_rejected(anonymous_client, mojang):
    assert anonymous_client.get(URL).status_code == 401
    assert anonymous_client.get(URL + "/skin").status_code == 401
    assert anonymous_client.put(URL, json={"identity": UUID}).status_code == 401
    assert anonymous_client.patch(URL, json={"show_hat": True}).status_code == 401
    assert anonymous_client.delete(URL).status_code == 401
    assert mojang["calls"] == []


@pytest.mark.parametrize(
    "url",
    [
        "https://example.com/skin.png",
        "http://127.0.0.1/skin",
        "https://textures.minecraft.net.evil.test/texture/" + "a" * 64,
        "https://textures.minecraft.net@localhost/texture/" + "a" * 64,
        TEXTURE + "?redirect=http://localhost",
        TEXTURE.replace(".net/", ".net:443/"),
        "file:///etc/passwd",
    ],
)
def test_texture_url_cannot_be_used_for_ssrf(client, mojang, url):
    mojang["texture"] = url
    assert client.put(URL, json={"identity": UUID}).status_code == 502
    assert len(mojang["calls"]) == 1


@pytest.mark.parametrize(
    "content",
    [b"not png", png((16, 16)), png()[:30], corrupt_png(), b"x" * (256 * 1024 + 1)],
)
def test_invalid_or_oversized_png_is_never_cached(client, session, mojang, content):
    mojang["png"] = content
    assert client.put(URL, json={"identity": UUID}).status_code == 502
    assert session.get(MinecraftProfile, 1) is None


@pytest.mark.parametrize(
    "status,expected", [(404, 404), (204, 404), (429, 503), (302, 502), (500, 502)]
)
def test_upstream_failures_are_bounded_and_do_not_follow_redirects(
    client, mojang, status, expected
):
    mojang["status"] = status
    assert client.put(URL, json={"identity": UUID}).status_code == expected
    assert len(mojang["calls"]) == 1


def test_texture_profile_mismatch_is_rejected(client, mojang):
    mojang["profile_id"] = "b" * 32
    assert client.put(URL, json={"identity": UUID}).status_code == 502
    assert len(mojang["calls"]) == 1


def test_default_mojang_skin_uses_steve_without_a_texture_download(client, mojang):
    mojang["texture"] = None
    response = client.put(URL, json={"identity": UUID})
    assert response.status_code == 200
    assert response.json()["uuid"] == UUID and response.json()["has_skin"] is False
    assert len(mojang["calls"]) == 1


def test_manual_update_rate_limit(client, mojang):
    for _ in range(2):
        assert client.put(URL, json={"identity": UUID}).status_code == 200
    count = len(mojang["calls"])
    assert client.put(URL, json={"identity": UUID}).status_code == 429
    assert len(mojang["calls"]) == count


@pytest.mark.parametrize(
    "payload",
    [
        b"not json",
        b"x" * (64 * 1024 + 1),
        b"{}",
        json.dumps({"id": UUID, "name": "TestPlayer", "properties": []}).encode(),
        json.dumps(
            {
                "id": UUID,
                "name": "TestPlayer",
                "properties": [{"name": "textures", "value": "not-base64!"}],
            }
        ).encode(),
    ],
)
def test_malformed_profile_response_never_replaces_cache(
    client, session, mojang, payload
):
    mojang["profile_response"] = payload
    assert client.put(URL, json={"identity": UUID}).status_code == 502
    assert session.get(MinecraftProfile, 1) is None


def test_hat_settings_are_strict_and_reject_identity_changes(client, mojang):
    assert client.patch(URL, json={"show_hat": "false"}).status_code == 422
    assert client.patch(URL, json={"show_hat": False, "uuid": UUID}).status_code == 422
    assert mojang["calls"] == []
