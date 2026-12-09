import asyncio
import json
from http.cookies import SimpleCookie
from time import time

import pytest
from fastapi import Response
from sqlmodel import select
from starlette.websockets import WebSocketDisconnect

from app.core.security import digest, issue_session, policy
from app.models.auth import (
    AuditEvent,
    BrowserSession,
    DeviceCredential,
    Organisation,
    OneTimeToken,
    User,
    World,
)
from app.models.blocks import Block
from app.models.computers import Computer
from app.websockets.events import ClientEvents, StreamContext


def account(session, username="bob", *, org_id=1, role="member"):
    if session.get(Organisation, org_id) is None:
        session.add(Organisation(id=org_id, name=f"Organisation {org_id}"))
        session.add(World(id=org_id, org_id=org_id, name="World"))
    user = User(username=username, org_id=org_id, role=role)
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def auth_headers(session, user):
    response = Response()
    issue_session(response, session, user)
    cookies = SimpleCookie()
    for header in response.headers.getlist("set-cookie"):
        cookies.load(header)
    return {
        "Cookie": "; ".join(f"{name}={value.value}" for name, value in cookies.items()),
        "X-CSRF-Token": cookies["cc_csrf"].value,
        "Origin": "http://localhost:5173",
    }


def key(client, headers=None, **data):
    response = client.post("/api/v1/enrollment-keys", json=data, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["key"]


def claim(client, secret, **pose):
    return client.post(
        "/api/v1/auth/device/enroll",
        json={
            "key": secret,
            "minecraft_id": 12,
            "x": 0,
            "y": 63,
            "z": 0,
            "direction": "north",
            **pose,
        },
    )


def test_anonymous_data_and_id_only_devices_are_rejected(anonymous_client):
    for path in ("blocks/", "computers/", "auth/me", "auth/members", "auth/worlds/1/dimensions"):
        assert anonymous_client.get("/api/v1/" + path).status_code == 401
    with anonymous_client.websocket_connect("/client/ws") as browser:
        with pytest.raises(WebSocketDisconnect):
            browser.receive_json()
    with anonymous_client.websocket_connect("/computer/ws?id=1") as turtle:
        assert turtle.receive_json()["message"] == "enrollment_required"


def test_login_csrf_origin_and_session_expiry(client, session):
    assert client.get("/api/v1/auth/me").json()["username"] == "admin"
    assert (
        client.post(
            "/api/v1/enrollment-keys", json={}, headers={"X-CSRF-Token": ""}
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/enrollment-keys",
            json={},
            headers={"Origin": "https://evil.example"},
        ).status_code
        == 403
    )
    with client.websocket_connect(
        "/client/ws", headers={"Origin": "https://evil.example"}
    ) as browser:
        with pytest.raises(WebSocketDisconnect) as closed:
            browser.receive_json()
        assert closed.value.code == 4403
    record = session.get(BrowserSession, digest(client.cookies["cc_session"]))
    record.expires_at = time() - 1
    session.add(record)
    session.commit()
    assert client.get("/api/v1/auth/me").status_code == 401


def test_default_registration_and_login_failures(client):
    assert client.get("/api/v1/auth/options").json()["registration_mode"] == "admin"
    assert (
        client.post(
            "/api/v1/auth/register",
            json={"username": "newuser", "password": "a-long-safe-password"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/auth/login", json={"username": "unknown", "password": "wrong"}
        ).status_code
        == 401
    )
    invalid = client.post(
        "/api/v1/auth/login", json={"username": "admin", "password": "sensitive" * 300}
    )
    assert invalid.status_code == 422
    assert "sensitive" not in invalid.text


def test_enrollment_is_single_use_scoped_and_revocable(client, session):
    secret = key(client)
    stored = session.get(OneTimeToken, digest(secret))
    assert 1790 < stored.expires_at - time() <= 1800
    response = claim(client, secret)
    assert response.status_code == 200
    device = response.json()
    computer = session.get(Computer, device["device_id"])
    assert (computer.owner_id, computer.org_id, computer.world_id) == (1, 1, 1)
    assert computer.minecraft_id == 12
    assert session.get(DeviceCredential, computer.id).token_hash != device["credential"]
    assert claim(client, secret).status_code == 400
    with client.websocket_connect(
        "/computer/ws", headers={"Authorization": "Bearer " + device["credential"]}
    ) as turtle:
        turtle.send_json(
            {
                "message": "register",
                "data": {
                    "label": "Owned",
                    "x": 0,
                    "y": 63,
                    "z": 0,
                    "direction": "north",
                    "owner_id": 999,
                    "org_id": 999,
                },
            }
        )
        assert turtle.receive_json()["data"]["owner_id"] == 1
        assert client.post(f"/api/v1/devices/{computer.id}/revoke").status_code == 200
        assert turtle.receive_json()["message"] == "enrollment_required"
    with client.websocket_connect(
        "/computer/ws", headers={"Authorization": "Bearer " + device["credential"]}
    ) as turtle:
        assert turtle.receive_json()["message"] == "enrollment_required"


def test_expired_key_and_failed_enrollment_do_not_claim_device(client, session):
    secret = key(client)
    token = session.get(OneTimeToken, digest(secret))
    token.expires_at = time() - 1
    session.add(token)
    session.commit()
    assert claim(client, secret).status_code == 400
    assert session.exec(select(Computer)).all() == []


def test_world_dimension_and_owner_isolation(client, session):
    bob = account(session)
    bob_headers = auth_headers(session, bob)
    foreign = account(session, "other", org_id=2)
    foreign_headers = auth_headers(session, foreign)
    assert (
        client.post(
            "/api/v1/blocks/", json={"name": "minecraft:stone", "x": 0, "y": 63, "z": 0}
        ).status_code
        == 201
    )
    assert client.get("/api/v1/blocks/", headers=bob_headers).json() == []
    assert (
        client.post(
            "/api/v1/blocks/",
            headers=bob_headers,
            json={"name": "minecraft:dirt", "x": 0, "y": 63, "z": 0},
        ).status_code
        == 201
    )
    assert (
        client.get("/api/v1/blocks/", headers=bob_headers).json()[0]["name"]
        == "minecraft:dirt"
    )
    org = session.get(Organisation, 1)
    org.share_map = True
    session.add(org)
    session.commit()
    assert len(client.get("/api/v1/blocks/", headers=bob_headers).json()) == 1
    assert client.get("/api/v1/blocks/", headers=foreign_headers).json() == []
    assert (
        client.get("/api/v1/blocks/?world_id=2", headers=bob_headers).status_code == 404
    )
    assert (
        client.get(
            "/api/v1/blocks/?dimension=minecraft:the_nether", headers=bob_headers
        ).json()
        == []
    )


def test_dimension_availability_uses_visible_turtles_and_displayed_blocks(client, session):
    bob = account(session)
    foreign = account(session, "other", org_id=2)
    headers = auth_headers(session, bob)
    pose = {"x": 0, "y": 63, "z": 0}
    scope = {"org_id": 1, "world_id": 1}
    session.add(World(id=3, org_id=1, name="Empty world"))
    nether = Block(**scope, **pose, owner_id=1, dimension="minecraft:the_nether", name="minecraft:stone")
    session.add_all([
        nether,
        Block(**scope, **pose, owner_id=1, dimension="pack:cleared", name="minecraft:stone"),
        Block(**scope, **pose, owner_id=bob.id, dimension="pack:mapped", name="minecraft:stone"),
        Computer(**scope, **pose, id=81, owner_id=bob.id, dimension="pack:sky", type="turtle"),
        Computer(**scope, **pose, id=82, owner_id=1, dimension="pack:private", type="turtle"),
        Computer(**scope, **pose, id=83, owner_id=bob.id, dimension="minecraft:the_end", type="gps"),
        Computer(**pose, id=84, org_id=2, world_id=2, owner_id=foreign.id,
                 dimension="pack:foreign", type="turtle"),
    ])
    session.flush()
    session.add(Block(**scope, **pose, owner_id=bob.id, dimension="pack:cleared", name="minecraft:air"))
    session.commit()

    url = "/api/v1/auth/worlds/1/dimensions"
    private = {"pack:cleared": False, "pack:mapped": True, "pack:sky": True}
    assert client.get(url, headers=headers).json() == private
    assert client.get("/api/v1/auth/worlds/2/dimensions", headers=headers).status_code == 404
    assert client.get("/api/v1/auth/worlds/3/dimensions", headers=headers).json() == {}

    organisation = session.get(Organisation, 1)
    organisation.share_map = True
    session.commit()
    with_map = private | {"minecraft:the_nether": True}
    assert client.get(url, headers=headers).json() == with_map

    organisation.share_turtles = True
    session.delete(nether)
    session.commit()
    assert client.get(url, headers=headers).json() == with_map | {
        "minecraft:the_nether": False,
        "pack:private": True,
    }


def test_independent_control_and_admin_visibility(client, session):
    bob = account(session)
    headers = auth_headers(session, bob)
    device_id = claim(client, key(client, headers), x=2).json()["device_id"]
    assert client.get(f"/api/v1/computers/{device_id}").status_code == 200
    assert (
        client.post(
            f"/api/v1/computers/{device_id}/execute", json={"command": "test"}
        ).status_code
        == 403
    )
    assert client.get("/api/v1/auth/server", headers=headers).status_code == 403
    assert (
        client.put(
            "/api/v1/auth/organisation",
            headers=headers,
            json={"share_map": True, "share_turtles": True, "share_control": True},
        ).status_code
        == 403
    )
    assert (
        client.put(
            "/api/v1/auth/organisation",
            json={"share_map": False, "share_turtles": False, "share_control": True},
        ).status_code
        == 400
    )


def test_permissions_change_forces_browser_resnapshot(client):
    with client.websocket_connect("/client/ws") as browser:
        browser.receive_json()
        assert (
            client.put(
                "/api/v1/auth/organisation",
                json={
                    "share_map": True,
                    "share_turtles": False,
                    "share_control": False,
                },
            ).status_code
            == 200
        )
        with pytest.raises(WebSocketDisconnect):
            browser.receive_json()


def test_live_fanout_filters_each_recipient(client, session):
    bob = account(session)
    headers = auth_headers(session, bob)
    cookie = SimpleCookie(headers["Cookie"])
    context = StreamContext(
        digest(cookie["cc_session"].value), bob.id, bob.org_id, 1, "minecraft:overworld"
    )
    events, socket = ClientEvents(), object()
    queue = events.subscribe(socket, {}, context)
    queue.get_nowait()
    payload = {
        "org_id": 1,
        "owner_id": 1,
        "world_id": 1,
        "dimension": "minecraft:overworld",
    }
    asyncio.run(events.publish("block", payload))
    assert queue.empty()
    org = session.get(Organisation, 1)
    org.share_map = True
    session.add(org)
    session.commit()
    asyncio.run(events.publish("block", payload))
    assert queue.get_nowait()["message"] == "block"
    asyncio.run(events.publish("computer", payload))
    assert queue.empty()
    asyncio.run(events.publish("block", {**payload, "org_id": 2}))
    assert queue.empty()


def test_invitation_and_public_signup_policy(client, session):
    config = policy(session)
    config.registration_mode = "invite"
    session.add(config)
    session.commit()
    invite = client.post("/api/v1/auth/invitations", json={}).json()["key"]
    body = {
        "username": "invited",
        "password": "a-long-safe-password",
        "invitation": invite,
    }
    assert client.post("/api/v1/auth/register", json=body).status_code == 201
    created = session.exec(select(User).where(User.username == "invited")).one()
    assert created.org_id == 1
    body["username"] = "replay"
    assert client.post("/api/v1/auth/register", json=body).status_code == 400
    config.registration_mode = "public"
    session.add(config)
    session.commit()
    assert (
        client.post(
            "/api/v1/auth/register",
            json={"username": "public", "password": "a-long-safe-password"},
        ).status_code
        == 201
    )
    created = session.exec(select(User).where(User.username == "public")).one()
    assert created.org_id != 1 and created.role == "owner"


def test_password_reset_revokes_sessions_and_cannot_replay(client, session):
    secret = client.post("/api/v1/auth/password-reset/1").json()["key"]
    assert (
        client.post(
            "/api/v1/auth/password/reset",
            json={"key": secret, "password": "a-new-long-safe-password"},
        ).status_code
        == 200
    )
    assert client.get("/api/v1/auth/me").status_code == 401
    assert (
        client.post(
            "/api/v1/auth/password/reset",
            json={"key": secret, "password": "another-long-password"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": "a-new-long-safe-password"},
        ).status_code
        == 200
    )


def test_last_owner_protection(client):
    assert (
        client.put(
            "/api/v1/auth/members/1", json={"role": "member", "enabled": True}
        ).status_code
        == 409
    )
    assert (
        client.put(
            "/api/v1/auth/members/1", json={"role": "owner", "enabled": False}
        ).status_code
        == 409
    )


def test_enrollment_attempt_rate_limit_and_request_body_cap(client):
    for _ in range(10):
        assert claim(client, "invalid").status_code == 400
    response = claim(client, "invalid")
    assert response.status_code == 429 and "retry-after" in response.headers
    assert client.post("/api/v1/auth/login", content="x" * 17000).status_code == 413


def test_block_upload_limit_keeps_heartbeats_working(client):
    device = claim(client, key(client)).json()
    with client.websocket_connect(
        "/computer/ws", headers={"Authorization": "Bearer " + device["credential"]}
    ) as turtle:
        pose = {"x": 0, "y": 63, "z": 0, "direction": "north"}
        turtle.send_json({"message": "register", "data": pose})
        turtle.receive_json()
        for index in range(11):
            turtle.send_json(
                {
                    "message": "block",
                    "data": {
                        "name": "minecraft:stone",
                        "x": index + 1,
                        "y": 63,
                        "z": 0,
                    },
                }
            )
        packet = turtle.receive_json()
        assert packet["message"] == "throttled" and packet["data"]["kind"] == "block"
        turtle.send_json({"message": "heartbeat", "data": pose})
        assert turtle.receive_json()["message"] == "heartbeat"


def test_security_audit_never_stores_credentials(client, session):
    secret = key(client)
    result = claim(client, secret).json()
    events = json.dumps(
        [row.model_dump() for row in session.exec(select(AuditEvent)).all()]
    )
    assert "device_enrolled" in events
    assert secret not in events and result["credential"] not in events


def test_reenrollment_rotates_only_target_device(client, session):
    first = claim(client, key(client)).json()
    replacement = key(client, computer_id=first["device_id"])
    second = claim(client, replacement).json()
    assert first["device_id"] == second["device_id"]
    assert first["credential"] != second["credential"]
    with client.websocket_connect(
        "/computer/ws", headers={"Authorization": "Bearer " + first["credential"]}
    ) as socket:
        assert socket.receive_json()["message"] == "enrollment_required"
    assert len(session.exec(select(Computer)).all()) == 1


def test_disabling_member_permanently_revokes_device_credentials(client, session):
    bob = account(session)
    device = claim(client, key(client, auth_headers(session, bob)), x=2).json()
    assert (
        client.put(
            f"/api/v1/auth/members/{bob.id}", json={"role": "member", "enabled": False}
        ).status_code
        == 200
    )
    assert session.get(DeviceCredential, device["device_id"]).revoked is True
    assert (
        client.put(
            f"/api/v1/auth/members/{bob.id}", json={"role": "member", "enabled": True}
        ).status_code
        == 200
    )
    with client.websocket_connect(
        "/computer/ws", headers={"Authorization": "Bearer " + device["credential"]}
    ) as socket:
        assert socket.receive_json()["message"] == "enrollment_required"


def test_world_and_dimension_are_bound_by_enrollment_not_packets(client, session):
    world = client.post("/api/v1/auth/worlds", json={"name": "Second world"}).json()
    device = claim(
        client, key(client, world_id=world["id"], dimension="minecraft:the_nether")
    ).json()
    assert client.get("/api/v1/computers/").json() == []
    with client.websocket_connect(
        "/computer/ws", headers={"Authorization": "Bearer " + device["credential"]}
    ) as socket:
        socket.send_json(
            {
                "message": "register",
                "data": {
                    "x": 0,
                    "y": 63,
                    "z": 0,
                    "direction": "north",
                    "world_id": 1,
                    "dimension": "minecraft:overworld",
                    "owner_id": 100,
                },
            }
        )
        packet = socket.receive_json()["data"]
        assert (
            packet["world_id"] == world["id"]
            and packet["dimension"] == "minecraft:the_nether"
        )
    assert (
        len(
            client.get(
                f"/api/v1/computers/?world_id={world['id']}&dimension=minecraft:the_nether"
            ).json()
        )
        == 1
    )


def test_device_quota_failure_does_not_consume_key(client, session):
    config = policy(session)
    config.devices_per_user = 1
    session.add(config)
    session.commit()
    claim(client, key(client))
    next_key = key(client)
    assert claim(client, next_key, x=2).status_code == 409
    config.devices_per_user = 2
    session.add(config)
    session.commit()
    assert claim(client, next_key, x=2).status_code == 200


def test_secure_cookie_prefix_and_flags(client, session, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "secure_cookies", True)
    response = Response()
    issue_session(response, session, session.get(User, 1))
    headers = response.headers.getlist("set-cookie")
    assert any(
        "__Host-cc_session=" in header and "HttpOnly" in header and "Secure" in header
        for header in headers
    )
    assert all("Domain=" not in header and "Path=/" in header for header in headers)


def test_revocation_cancels_pending_replacement_keys(client):
    device = claim(client, key(client)).json()
    replacement = key(client, computer_id=device["device_id"])
    assert (
        client.post(f"/api/v1/devices/{device['device_id']}/revoke").status_code == 200
    )
    assert claim(client, replacement).status_code == 400
    pending = key(client)
    assert client.post("/api/v1/enrollment-keys/revoke").status_code == 200
    assert claim(client, pending, x=2).status_code == 400


def test_invitation_rechecks_issuer_permissions(client, session):
    admin = account(session, role="admin")
    config = policy(session)
    config.registration_mode = "invite"
    session.add(config)
    session.commit()
    invitation = client.post(
        "/api/v1/auth/invitations", json={}, headers=auth_headers(session, admin)
    ).json()["key"]
    admin.role = "member"
    session.add(admin)
    session.commit()
    assert (
        client.post(
            "/api/v1/auth/register",
            json={
                "username": "invitee",
                "password": "a-long-safe-password",
                "invitation": invitation,
            },
        ).status_code
        == 403
    )
