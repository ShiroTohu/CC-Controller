"""Map overrides never become turtle evidence, including shared-row races."""

import pytest
from sqlmodel import select

from app.models.auth import Organisation, User, World
from app.models.blocks import Block
from app.models.computers import Computer
from app.schemas.block import BlockCreate
from app.services.observations import store_observations
from tests.conftest import TEST_HASH

PATH = "/api/v1/blocks/1/64/2"
CELL = {"x": 1, "y": 64, "z": 2}
CHUNK = {"x": 0, "y": 4, "z": 0}


def create(client, name="minecraft:oak_stairs", **values):
    response = client.post("/api/v1/blocks/", json={**CELL, "name": name, **values})
    assert response.status_code == 201, response.text
    return client.get(PATH).json()


def patch(client, revision, properties, *, path=PATH, params=None):
    return client.patch(
        path + "/properties", params=params,
        json={"expected_revision": revision, "properties": properties},
    )


def chunk(client):
    response = client.post("/api/v1/blocks/chunks", json={"chunks": [CHUNK]})
    assert response.status_code == 200
    return response.json()["chunks"][0]


def turtle(session):
    row = Computer(id=101, org_id=1, owner_id=1, world_id=1, x=10, y=64, z=10)
    session.add(row)
    session.commit()
    return row


def observe(session, device, **values):
    rows = store_observations(
        session, device, [BlockCreate(**CELL, name="minecraft:oak_stairs", **values)]
    )
    session.commit()
    session.expire_all()
    return rows


def test_manual_edit_clear_reload_and_section_revision(client, session):
    observed = {"facing": "north", "half": "bottom"}
    details = create(client, state=observed, direction="north")
    assert details["editable"] is True
    assert isinstance(details["state_revision"], str)
    before = chunk(client)
    assert "manual_state" not in before["blocks"][0]
    edited = patch(client, details["state_revision"], {"half": "top", "shape": "inner_left"})
    assert edited.status_code == 200, edited.text
    updated = edited.json()
    assert updated["state"] == observed and updated["direction"] == "north"
    assert updated["manual_state"] == {"half": "top", "shape": "inner_left"}
    assert updated["state_revision"] != details["state_revision"]
    assert client.get(PATH).json() == updated
    after = chunk(client)
    assert after["revision"] != before["revision"]
    assert after["blocks"][0]["manual_state"] == updated["manual_state"]
    assert after["blocks"][0]["state"] == observed
    assert "state_revision" not in after["blocks"][0]
    assert "editable" not in after["blocks"][0]
    # A manual edit has no effect on the stored state used by planning/mining.
    row = session.exec(select(Block)).one()
    assert row.state == observed and row.direction == "north"
    assert patch(client, details["state_revision"], {"half": "bottom"}).status_code == 409
    cleared = patch(client, updated["state_revision"], {"half": None, "shape": None})
    assert cleared.status_code == 200
    assert not cleared.json().get("manual_state")
    assert cleared.json()["state"] == observed
    assert cleared.json()["state_revision"] != updated["state_revision"]


def test_inspections_retire_only_reported_manual_keys_and_bare_reports_preserve(client, session):
    details = create(client, state={"facing": "north"})
    response = patch(client, details["state_revision"], {"facing": "east", "half": "top", "shape": "straight"})
    revision = response.json()["state_revision"]
    device = turtle(session)
    assert observe(session, device) == []
    assert client.get(PATH).json()["state_revision"] == revision
    # Even a legacy direction-only update cannot confirm manual properties.
    observe(session, device, direction="south")
    bare = client.get(PATH).json()
    assert bare["manual_state"] == {"facing": "east", "half": "top", "shape": "straight"}
    observe(session, device, state={"facing": "east"})
    confirmed = client.get(PATH).json()
    assert confirmed["state"] == {"facing": "east"}
    assert confirmed["manual_state"] == {"half": "top", "shape": "straight"}
    assert confirmed["state_revision"] != revision
    assert patch(client, revision, {"half": "bottom"}).status_code == 409
    observe(session, device, state={"half": "bottom"})
    assert client.get(PATH).json()["manual_state"] == {"shape": "straight"}
    observe(session, device, state={})
    assert client.get(PATH).json()["manual_state"] == {"shape": "straight"}
    store_observations(session, device, [BlockCreate(**CELL, name="minecraft:stone")])
    session.commit()
    replaced = client.get(PATH).json()
    assert replaced["state"] is None and not replaced.get("manual_state")
    assert replaced["name"] == "minecraft:stone"


def test_rest_observations_retire_manual_and_replacements_clear_old_state(client):
    details = create(client, state={"half": "bottom"})
    manual = patch(client, details["state_revision"], {"half": "top"}).json()
    same = client.put(PATH, json={"name": details["name"]}).json()
    assert same["manual_state"] == {"half": "top"}
    verified = client.put(PATH, json={"state": {"half": "bottom"}}).json()
    assert not verified.get("manual_state") and verified["state"] == {"half": "bottom"}
    assert patch(client, manual["state_revision"], {"half": "top"}).status_code == 409
    details = client.get(PATH).json()
    assert patch(client, details["state_revision"], {"shape": "straight"}).status_code == 200
    replaced = client.put(PATH, json={"name": "minecraft:dirt"}).json()
    assert replaced["state"] is None and not replaced.get("manual_state")


def test_shared_displayed_winner_is_readonly_even_with_older_owned_row(client, session):
    owned = create(client)
    session.add(User(id=2, org_id=1, username="peer", password_hash=TEST_HASH, role="member"))
    session.commit()
    session.add(Block(**CELL, org_id=1, owner_id=2, world_id=1, name="minecraft:oak_stairs"))
    session.commit()
    shown = client.get(PATH).json()
    assert shown["state_revision"] != owned["state_revision"]
    assert shown["editable"] is False
    for token in (owned["state_revision"], shown["state_revision"]):
        assert patch(client, token, {"half": "top"}).status_code == 403
    assert all(row.manual_state is None for row in session.exec(select(Block)))


def test_writes_are_world_dimension_scoped_and_missing_rows_are_404(client, session):
    details = create(client)
    session.add(World(id=2, org_id=1, name="Other world"))
    session.commit()
    for params in ({"world_id": 2}, {"dimension": "minecraft:the_nether"}):
        assert patch(client, details["state_revision"], {"half": "top"}, params=params).status_code == 404
    assert patch(client, details["state_revision"], {"half": "top"}, path="/api/v1/blocks/2/64/2").status_code == 404
    assert patch(client, details["state_revision"], {"half": "top"}, params={"world_id": 999}).status_code == 404
    assert patch(client, details["state_revision"], {"half": "top"}, params={"dimension": "bad"}).status_code == 422
    session.add(Organisation(id=2, name="Foreign"))
    session.add(World(id=3, org_id=2, name="Foreign world"))
    session.commit()
    assert patch(client, details["state_revision"], {"half": "top"}, params={"world_id": 3}).status_code == 404
    assert not client.get(PATH).json().get("manual_state")


def test_aba_content_and_delete_recreate_do_not_reuse_revisions(client):
    initial = create(client)
    a = patch(client, initial["state_revision"], {"half": "top"}).json()
    b = patch(client, a["state_revision"], {"half": None}).json()
    assert b["state"] == initial["state"]
    assert b["state_revision"] != initial["state_revision"]
    assert patch(client, initial["state_revision"], {"half": "top"}).status_code == 409
    assert client.delete(PATH).status_code == 204
    recreated = create(client)
    assert recreated["state_revision"] != b["state_revision"]
    assert patch(client, b["state_revision"], {"half": "top"}).status_code == 409


@pytest.mark.parametrize("name,properties", [
    ("oak_slab", {"type": "double", "waterlogged": False}),
    ("stone_stairs", {"facing": "west", "half": "top", "shape": "outer_right", "waterlogged": True}),
    ("oak_door", {"half": "upper", "hinge": "right", "facing": "east", "open": True, "powered": "false"}),
    ("iron_trapdoor", {"half": "bottom", "facing": "south", "open": "true", "powered": False, "waterlogged": False}),
    ("wall_torch", {"facing": "north"}),
    ("soul_wall_torch", {"facing": "west"}),
    ("redstone_wall_torch", {"facing": "south", "lit": False}),
    ("stone_button", {"face": "ceiling", "facing": "east", "powered": True}),
    ("oak_button", {"face": "floor", "pressed": "false"}),
    ("lever", {"face": "ceiling", "facing": "north", "powered": True}),
    ("ladder", {"facing": "north"}),
    ("soul_lantern", {"hanging": True, "waterlogged": False}),
    ("tall_grass", {"half": "upper"}),
    ("oak_pressure_plate", {"powered": False}),
    ("heavy_weighted_pressure_plate", {"power": 15}),
    ("light_weighted_pressure_plate", {"power": "0"}),
    ("wheat", {"age": "7"}),
    ("stripped_oak_log", {"axis": "z"}),
    ("spruce_wood", {"axis": "x"}),
    ("crimson_stem", {"axis": "y"}),
    ("stripped_warped_hyphae", {"axis": "x"}),
    ("bamboo_block", {"axis": "y"}),
])
def test_valid_mojang_domains(client, name, properties):
    details = create(client, name="minecraft:" + name)
    response = patch(client, details["state_revision"], properties)
    assert response.status_code == 200, response.text
    assert response.json()["manual_state"] == properties
    assert response.json()["state"] is None


def test_button_inspection_confirms_powered_and_pressed_as_one_property(client, session):
    initial = create(client, name="minecraft:oak_button", state={"powered": False})
    edited = patch(client, initial["state_revision"], {"pressed": "true"}).json()
    assert edited["manual_state"] == {"pressed": "true"}
    device = turtle(session)
    store_observations(
        session, device,
        [BlockCreate(**CELL, name="minecraft:oak_button", state={"powered": False})],
    )
    session.commit()
    confirmed = client.get(PATH).json()
    assert confirmed["state"] == {"powered": False}
    assert not confirmed.get("manual_state")


@pytest.mark.parametrize("name,properties", [
    ("oak_slab", {"type": "upper"}),
    ("oak_slab", {"half": "top"}),
    ("oak_stairs", {"facing": "up"}),
    ("oak_stairs", {"shape": "curve"}),
    ("oak_door", {"half": "top"}),
    ("oak_door", {"hinge": "middle"}),
    ("oak_door", {"open": 1}),
    ("oak_door", {"powered": "yes"}),
    ("oak_trapdoor", {"half": "upper"}),
    ("wall_torch", {"facing": "down"}),
    ("torch", {"facing": "north"}),
    ("stone_button", {"face": "side"}),
    ("stone_pressure_plate", {"facing": "west"}),
    ("heavy_weighted_pressure_plate", {"power": 16}),
    ("heavy_weighted_pressure_plate", {"power": True}),
    ("wheat", {"age": 8}),
    ("wheat", {"age": True}),
    ("wheat", {"age": "07"}),
    ("oak_log", {"axis": "north"}),
    ("pumpkin_stem", {"axis": "x"}),
    ("mushroom_stem", {"axis": "y"}),
    ("stone", {"arbitrary": "invented"}),
])
def test_invalid_domain_is_atomic(client, name, properties):
    details = create(client, name="minecraft:" + name)
    assert patch(client, details["state_revision"], properties).status_code == 422
    assert client.get(PATH).json() == details


def test_generic_properties_require_existing_scalars_with_matching_types(client):
    details = create(client, name="mod:machine", state={"running": True, "level": 4, "mode": "idle"})
    response = patch(client, details["state_revision"], {"running": False, "level": 5, "mode": "active"})
    assert response.status_code == 200
    token = response.json()["state_revision"]
    for properties in ({"level": True}, {"mode": 1}, {"running": "false"}, {"new": "value"}):
        assert patch(client, token, properties).status_code == 422
    assert client.get(PATH).json()["state"] == details["state"]


def test_existing_generic_manual_values_survive_partial_inspections_and_backups(client, session):
    details = create(client, name="mod:machine", state={"level": 4, "mode": "idle"})
    edited = patch(client, details["state_revision"], {"level": 5}).json()
    device = turtle(session)
    store_observations(
        session, device, [BlockCreate(**CELL, name="mod:machine", state={"mode": "active"})]
    )
    session.commit()
    current = client.get(PATH).json()
    assert current["state"] == {"mode": "active"}
    assert current["manual_state"] == edited["manual_state"]
    assert patch(client, current["state_revision"], {"level": 6}).status_code == 200
    backup = client.get("/api/v1/world-backups/export?world_id=1").json()
    assert backup["blocks"][0]["manual_state"] == {"level": 6}
    preview = client.post("/api/v1/world-backups/preview", json={"backup": backup})
    assert preview.status_code == 200, preview.text


def test_upsert_events_refresh_preloaded_rows_and_fill_only_does_not_confirm(client, session):
    details = create(client, state={"half": "bottom"})
    assert patch(client, details["state_revision"], {"half": "top"}).status_code == 200
    device = turtle(session)
    cached = session.exec(select(Block)).one()
    assert cached.manual_state == {"half": "top"}
    assert store_observations(
        session, device, [BlockCreate(**CELL, name="minecraft:oak_stairs", state={"half": "top"})],
        fill_only=True,
    ) == []
    session.commit()
    assert cached.manual_state == {"half": "top"}
    rows = store_observations(
        session, device, [BlockCreate(**CELL, name="minecraft:oak_stairs", state={"half": "bottom"})]
    )
    assert len(rows) == 1 and rows[0] is cached
    assert rows[0].manual_state is None
    assert rows[0].state == {"half": "bottom"}
    session.commit()


@pytest.mark.parametrize("payload", [
    {},
    {"expected_revision": 1, "properties": {"half": "top"}},
    {"expected_revision": "x", "properties": {}},
    {"expected_revision": "x", "properties": {"half": []}},
    {"expected_revision": "x", "properties": {"half": {}}},
    {"expected_revision": "x", "properties": {"half": 1.5}},
    {"expected_revision": "x", "properties": {"Half": "top"}},
    {"expected_revision": "x", "properties": {"half": "x" * 129}},
    {"expected_revision": "x", "properties": {str(i): None for i in range(65)}},
    {"expected_revision": "x", "properties": {"half": "top"}, "name": "minecraft:dirt"},
    {"expected_revision": "x", "properties": {"half": "top"}, "owner_id": 2},
])
def test_invalid_patch_envelopes(client, payload):
    create(client)
    assert client.patch(PATH + "/properties", json=payload).status_code == 422


def test_auth_csrf_and_air_editability(client):
    details = create(client, name="minecraft:air")
    assert details["editable"] is False
    assert patch(client, details["state_revision"], {"half": "top"}).status_code == 422
    client.headers["X-CSRF-Token"] = "wrong"
    assert patch(client, details["state_revision"], {"half": "top"}).status_code == 403


def test_anonymous_cannot_edit(anonymous_client):
    assert patch(anonymous_client, "revision", {"half": "top"}).status_code == 401


def test_manual_edits_publish_legacy_and_chunk_updates(client):
    details = create(client)
    with client.websocket_connect("/client/ws?world_id=1") as legacy:
        initial = legacy.receive_json()["data"]["blocks"][0]
        assert initial["state"] is None and not initial.get("manual_state")
        with client.websocket_connect("/client/ws?world_id=1&terrain=true") as stream:
            assert stream.receive_json()["message"] == "devices"
            stream.send_json({"generation": 1, "chunks": [CHUNK]})
            before = stream.receive_json()["data"]["chunks"][0]["revision"]
            response = patch(client, details["state_revision"], {"half": "top"})
            assert response.status_code == 200
            event = legacy.receive_json()
            assert event["message"] == "block"
            assert event["data"]["state"] is None
            assert event["data"]["manual_state"] == {"half": "top"}
            assert event["data"]["state_revision"] == response.json()["state_revision"]
            updated = stream.receive_json()
            assert updated["message"] == "terrain"
            assert updated["data"]["chunks"][0]["revision"] != before
    with client.websocket_connect("/client/ws?world_id=1") as reconnected:
        snapshot = reconnected.receive_json()["data"]["blocks"][0]
        assert snapshot["state"] is None and snapshot["manual_state"] == {"half": "top"}
