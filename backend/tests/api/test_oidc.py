from time import time
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from authlib.jose import JsonWebKey, JsonWebToken
from sqlmodel import select

from app.api.v1.endpoints import oidc
from app.core.config import get_settings
from app.core.security import policy
from app.models.auth import OIDCFlow, OIDCIdentity


@pytest.fixture
def provider(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "oidc_issuer", "https://issuer.example")
    monkeypatch.setattr(settings, "oidc_client_id", "controller")
    monkeypatch.setattr(settings, "oidc_client_secret", "provider-secret")
    private = JsonWebKey.generate_key(
        "RSA", 2048, is_private=True, options={"kid": "test"}
    )
    public = private.as_dict(is_private=False)

    def signed(nonce, **changes):
        claims = {
            "iss": settings.oidc_issuer,
            "aud": settings.oidc_client_id,
            "sub": "subject-123",
            "iat": int(time()),
            "exp": int(time()) + 300,
            "nonce": nonce,
            **changes,
        }
        return (
            JsonWebToken(["RS256"])
            .encode({"alg": "RS256", "kid": "test"}, claims, private)
            .decode()
        )

    return signed, {"keys": [public]}


def test_id_token_signature_and_claims(provider):
    signed, jwks = provider
    assert oidc.verify_id_token(signed("nonce"), jwks, "nonce")["sub"] == "subject-123"
    for changes in (
        {"iss": "https://evil.example"},
        {"aud": "other-app"},
        {"nonce": "wrong"},
        {"exp": int(time()) - 100},
        {"aud": ["controller", "other"], "azp": "other"},
    ):
        with pytest.raises(Exception):
            oidc.verify_id_token(signed("nonce", **changes), jwks, "nonce")


def mock_provider(monkeypatch, session, provider):
    signed, jwks = provider
    discovery = {
        "issuer": "https://issuer.example",
        "authorization_endpoint": "https://issuer.example/authorize",
        "token_endpoint": "https://issuer.example/token",
        "jwks_uri": "https://issuer.example/jwks",
    }
    observed = {}

    def handle(request):
        if request.url.path.endswith("openid-configuration"):
            return httpx.Response(200, json=discovery)
        if request.url.path == "/jwks":
            return httpx.Response(200, json=jwks)
        if request.url.path == "/token":
            observed["body"] = request.content.decode()
            return httpx.Response(
                200,
                json={
                    "access_token": "not-persisted",
                    "token_type": "Bearer",
                    "id_token": signed(observed["nonce"]),
                },
            )
        raise AssertionError(request.url)

    transport = httpx.MockTransport(handle)
    original_http, original_oauth = httpx.AsyncClient, oidc.AsyncOAuth2Client
    monkeypatch.setattr(
        oidc,
        "HTTPClient",
        lambda **kwargs: original_http(transport=transport, **kwargs),
    )
    monkeypatch.setattr(
        oidc,
        "AsyncOAuth2Client",
        lambda *args, **kwargs: original_oauth(*args, transport=transport, **kwargs),
    )
    return observed


@pytest.mark.parametrize("frontend", ["", "http://localhost:5174"])
def test_oidc_linking_and_state_replay(
    client, session, provider, monkeypatch, frontend
):
    monkeypatch.setattr(get_settings(), "frontend_base_url", frontend)
    row = policy(session)
    row.login_mode = "both"
    session.add(row)
    session.commit()
    observed = mock_provider(monkeypatch, session, provider)
    started = client.post("/api/v1/auth/oidc/start", json={"link": True})
    assert started.status_code == 200
    query = parse_qs(urlsplit(started.json()["url"]).query)
    assert query["code_challenge_method"] == ["S256"]
    assert query["scope"] == ["openid profile"]
    state = query["state"][0]
    observed["nonce"] = query["nonce"][0]
    flow = session.exec(select(OIDCFlow)).one()
    assert flow.state_hash != state
    result = client.get(
        "/api/v1/auth/oidc/callback",
        params={"state": state, "code": "test-code"},
        follow_redirects=False,
    )
    assert result.status_code == 303, result.text
    assert (
        result.headers["location"]
        == (frontend or get_settings().public_base_url).rstrip("/") + "/"
    )
    assert "code_verifier=" in observed["body"]
    identity = session.exec(select(OIDCIdentity)).one()
    assert identity.user_id == 1 and identity.subject == "subject-123"
    assert (
        client.get(
            "/api/v1/auth/oidc/callback", params={"state": state, "code": "test-code"}
        ).status_code
        == 400
    )


def test_oidc_cannot_bypass_admin_created_registration(
    client, session, provider, monkeypatch
):
    row = policy(session)
    row.login_mode = "both"
    session.add(row)
    session.commit()
    observed = mock_provider(monkeypatch, session, provider)
    started = client.post("/api/v1/auth/oidc/start", json={})
    query = parse_qs(urlsplit(started.json()["url"]).query)
    observed["nonce"] = query["nonce"][0]
    result = client.get(
        "/api/v1/auth/oidc/callback",
        params={"state": query["state"][0], "code": "test-code"},
    )
    assert result.status_code == 403
    assert session.exec(select(OIDCIdentity)).all() == []


def test_oidc_state_cookie_is_required(client, session, provider, monkeypatch):
    row = policy(session)
    row.login_mode = "both"
    session.add(row)
    session.commit()
    assert (
        client.get("/api/v1/auth/oidc/callback?state=forged&code=forged").status_code
        == 400
    )
