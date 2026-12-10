import pytest

from app.core.rate_limits import RateLimits, block_upload_burst


def test_admin_can_raise_block_rate_for_fast_tick_servers(client):
    settings = client.get("/api/v1/auth/server").json()
    assert (settings["blocks_per_user"], settings["blocks_per_org"]) == (0, 0)
    settings["blocks_per_minute"] = 30000
    response = client.put("/api/v1/auth/server", json=settings)
    assert response.status_code == 200, response.text
    assert client.get("/api/v1/auth/server").json()["blocks_per_minute"] == 30000
    settings["blocks_per_minute"] = 600001
    assert client.put("/api/v1/auth/server", json=settings).status_code == 422


def test_admin_can_change_terrain_caps_independently(client):
    url = "/api/v1/auth/server"
    settings = client.get(url).json()
    for caps in ((100, 0), (0, 500), (0, 0)):
        settings["blocks_per_user"], settings["blocks_per_org"] = caps
        response = client.put(url, json=settings)
        assert response.status_code == 200, response.text
        saved = client.get(url).json()
        assert (saved["blocks_per_user"], saved["blocks_per_org"]) == caps
    for invalid in (-1, 99, False):
        response = client.put(url, json=settings | {"blocks_per_user": invalid})
        assert response.status_code == 422


def test_fast_tick_observation_batches_have_sufficient_burst_capacity(monkeypatch):
    clock = [0.0]
    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: clock[0])
    limits = RateLimits()
    rate = 30000
    # Forty surveys/second, six observations each, remains below 500 observations/s.
    for _ in range(400):
        limits.consume(
            ("fast-turtle", 1), rate, burst=block_upload_burst(rate, 10), amount=6
        )
        clock[0] += 0.025
    assert block_upload_burst(300, 10) == 10


def test_block_rate_still_enforces_configured_limit(monkeypatch):
    from fastapi import HTTPException

    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: 0.0)
    limits = RateLimits()
    limits.consume(
        ("bounded", 1), 30000, burst=block_upload_burst(30000, 10), amount=500
    )
    with pytest.raises(HTTPException) as error:
        limits.consume(("bounded", 1), 30000, burst=block_upload_burst(30000, 10))
    assert error.value.status_code == 429


def test_fast_tick_planner_control_scales_with_upload_policy(
    client, session, monkeypatch
):
    from app.core.security import digest, policy
    from app.models.auth import DeviceCredential
    from app.models.computers import Computer
    from app.schemas.exploration import ExplorationRequest
    from app.services.server_exploration import control

    clock = [0.0]
    monkeypatch.setattr("app.core.rate_limits.monotonic", lambda: clock[0])
    settings = policy(session)
    settings.blocks_per_minute = 30000
    session.add(settings)
    pose = dict(x=0, y=63, z=0, direction="north")
    session.add(
        Computer(id=83, org_id=1, owner_id=1, world_id=1, type="turtle", **pose)
    )
    session.add(DeviceCredential(computer_id=83, token_hash=digest("fast-tick-secret")))
    session.commit()
    for sequence in range(201):
        response, *_ = control(
            "Bearer fast-tick-secret",
            ExplorationRequest(
                op="start" if sequence == 0 else "pause",
                run="fast-tick",
                sequence=sequence,
                pose=pose,
                fuel=1000,
            ),
        )
        assert response["sequence"] == sequence
        clock[0] += 0.025
