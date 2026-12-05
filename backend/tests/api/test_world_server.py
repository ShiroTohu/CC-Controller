from tests.api.test_authentication import account, auth_headers


def test_world_server_permissions_and_validation(client, session, monkeypatch):
    user = account(session, role="admin")
    headers = auth_headers(session, user)
    response = client.post(
        "/api/v1/auth/worlds",
        json={"name": "Server world", "server_address": " play.example.com:25565 "},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    world = response.json()
    assert world["server_address"] == "play.example.com:25565"
    url = f"/api/v1/auth/worlds/{world['id']}"
    assert (
        client.put(
            url + "/server",
            json={"server_address": "http://localhost/"},
            headers=headers,
        ).status_code
        == 422
    )
    assert (
        client.put(
            url + "/server", json={"server_address": ""}, headers=headers
        ).status_code
        == 200
    )

    async def icon(address):
        assert address == ""
        return None

    monkeypatch.setattr("app.services.server_icon.server_icon", icon)
    assert client.get(url + "/icon", headers=headers).json() == {"icon": None}
    member = account(session, username="member")
    member_headers = auth_headers(session, member)
    assert (
        client.put(
            url + "/server",
            json={"server_address": "example.com"},
            headers=member_headers,
        ).status_code
        == 403
    )
    outsider = account(session, username="outsider", org_id=9, role="admin")
    outsider_headers = auth_headers(session, outsider)
    assert client.get(url + "/icon", headers=outsider_headers).status_code == 404
    assert (
        client.put(
            url + "/server", json={"server_address": ""}, headers=outsider_headers
        ).status_code
        == 404
    )
