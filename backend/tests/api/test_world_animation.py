from sqlalchemy import create_engine, text
from app.core.migrations import migrate_world_tick_speed
from tests.api.test_authentication import account, auth_headers


def test_tick_speed_is_defaulted_persisted_and_permission_scoped(client, session):
    owner = account(session, username="animation-owner", role="owner", org_id=9)
    headers = auth_headers(session, owner)
    assert (
        client.get("/api/v1/auth/me", headers=headers).json()["worlds"][0]["tick_speed"]
        == 20
    )
    url = "/api/v1/auth/worlds/9/animation"
    result = client.put(url, json={"tick_speed": 10}, headers=headers)
    assert result.status_code == 200, result.text
    assert result.json()["tick_speed"] == 10
    assert (
        client.get("/api/v1/auth/me", headers=headers).json()["worlds"][0]["tick_speed"]
        == 10
    )
    for invalid in [0, 1001, True, "20"]:
        assert (
            client.put(url, json={"tick_speed": invalid}, headers=headers).status_code
            == 422
        )
    member = account(session, username="animation-member", org_id=9)
    assert (
        client.put(
            url, json={"tick_speed": 30}, headers=auth_headers(session, member)
        ).status_code
        == 403
    )
    outsider = account(session, username="animation-outsider", org_id=10, role="owner")
    assert (
        client.put(
            url, json={"tick_speed": 30}, headers=auth_headers(session, outsider)
        ).status_code
        == 404
    )


def test_tick_speed_migration_preserves_world_metadata():
    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(
            text("CREATE TABLE world (id INTEGER PRIMARY KEY, name TEXT)")
        )
        connection.execute(text("INSERT INTO world VALUES (7, 'Existing world')"))
    migrate_world_tick_speed(engine)
    migrate_world_tick_speed(engine)
    with engine.connect() as connection:
        assert tuple(connection.execute(text("SELECT * FROM world")).one()) == (
            7,
            "Existing world",
            20,
        )
