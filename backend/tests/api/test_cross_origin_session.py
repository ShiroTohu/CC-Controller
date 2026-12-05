import pytest
from app.core.config import Settings
from app.core.security import cookie_name
from tests.conftest import TEST_PASSWORD


def test_remote_csrf_header_and_credentialed_cors(client):
    origin = "http://localhost:5174"
    response = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": TEST_PASSWORD},
        headers={"Origin": origin},
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin
    assert response.headers["access-control-allow-credentials"] == "true"
    assert "X-CSRF-Token" in response.headers["access-control-expose-headers"]
    csrf = response.headers["x-csrf-token"]
    assert csrf == client.cookies[cookie_name("cc_csrf")]
    me = client.get("/api/v1/auth/me", headers={"Origin": origin})
    assert me.headers["x-csrf-token"] == csrf
    update = client.post(
        "/api/v1/auth/worlds",
        json={"name": "Remote world"},
        headers={"Origin": origin, "X-CSRF-Token": csrf},
    )
    assert update.status_code == 201
    assert (
        client.post(
            "/api/v1/auth/worlds",
            json={"name": "Denied"},
            headers={"Origin": origin, "X-CSRF-Token": ""},
        ).status_code
        == 403
    )
    hostile = client.get(
        "/api/v1/auth/me", headers={"Origin": "https://hostile.example"}
    )
    assert "access-control-allow-origin" not in hostile.headers
    assert (
        client.post(
            "/api/v1/auth/worlds",
            json={"name": "Denied"},
            headers={"Origin": "https://hostile.example", "X-CSRF-Token": csrf},
        ).status_code
        == 403
    )


def test_remote_api_configuration_requires_secure_explicit_trust():
    with pytest.raises(ValueError):
        Settings(_env_file=None, cookie_samesite="none", secure_cookies=False)
    with pytest.raises(ValueError):
        Settings(_env_file=None, cors_origins=["*"])
    with pytest.raises(ValueError):
        Settings(
            _env_file=None,
            frontend_base_url="https://frontend.example",
            cors_origins=[],
        )
    config = Settings(
        _env_file=None,
        cookie_samesite="none",
        secure_cookies=True,
        frontend_base_url="https://frontend.example",
        cors_origins=["https://frontend.example"],
    )
    assert config.cookie_samesite == "none"


def test_same_site_none_session_cookies_require_secure(client, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "secure_cookies", True)
    monkeypatch.setattr(get_settings(), "cookie_samesite", "none")
    response = client.post(
        "/api/v1/auth/login", json={"username": "admin", "password": TEST_PASSWORD}
    )
    cookies = response.headers.get_list("set-cookie")
    assert len(cookies) == 2
    assert all(
        "SameSite=none" in cookie and "Secure" in cookie and "__Host-" in cookie
        for cookie in cookies
    )
