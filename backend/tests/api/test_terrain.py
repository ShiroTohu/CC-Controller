from app.models.auth import Organisation, User
from app.services.access import get_scope
from app.services.terrain import CACHE_EPOCH, chunk_index, read_chunks
from app.schemas.terrain import ChunkRead
from app.websockets.events import client_events


CHUNK = {"x": -1, "y": 4, "z": -2}
BLOCK = {"x": -16, "y": 64, "z": -17, "name": "minecraft:stone"}


def fetch(client, known=None):
    response = client.post(
        "/api/v1/blocks/chunks", json={"chunks": [{**CHUNK, "revision": known}]}
    )
    assert response.status_code == 200, response.text
    return response.json()["chunks"]


def test_chunk_versions_follow_changes_and_deletions(client):
    cold = fetch(client)[0]
    assert cold["blocks"] == [] and fetch(client, cold["revision"]) == []
    assert client.post("/api/v1/blocks/", json=BLOCK).status_code == 201
    loaded = fetch(client, cold["revision"])[0]
    assert loaded["blocks"] == [{**BLOCK, "direction": None}]
    assert fetch(client, loaded["revision"]) == []
    path = "/api/v1/blocks/-16/64/-17"
    assert client.put(path, json={"name": BLOCK["name"]}).status_code == 200
    assert fetch(client, loaded["revision"]) == []
    assert client.delete(path).status_code == 204
    removed = fetch(client, loaded["revision"])[0]
    assert removed["blocks"] == []
    assert removed["revision"] != loaded["revision"]


def test_local_cache_marks_only_stable_bodies_and_matches_index(client, monkeypatch):
    assert client.post("/api/v1/blocks/", json=BLOCK).status_code == 201
    index = client.get("/api/v1/blocks/chunk-index").json()
    response = client.post("/api/v1/blocks/chunks?cache=true", json={"chunks": [CHUNK]})
    assert response.status_code == 200
    section = response.json()
    assert section["cache_epoch"] == index["cache_epoch"] == CACHE_EPOCH
    assert section["chunks"][0]["revision"] == index["chunks"][0]["revision"]

    monkeypatch.setattr("app.api.v1.endpoints.blocks.chunk_versions", lambda *_: {})
    raced = client.post("/api/v1/blocks/chunks?cache=true", json={"chunks": [CHUNK]})
    assert raced.status_code == 200
    assert raced.json() == {"chunks": section["chunks"]}


def test_private_observation_does_not_advance_other_members_revision(client, session):
    org = session.get(Organisation, 1)
    org.share_map = False
    member = User(org_id=1, username="viewer", password_hash="fixture", role="member")
    session.add_all([org, member])
    session.commit()
    private = get_scope(session, member, 1)
    request = ChunkRead(**CHUNK)
    before = read_chunks(session, private, [request])[0]
    assert client.post("/api/v1/blocks/", json=BLOCK).status_code == 201
    assert read_chunks(session, private, [request])[0] == before
    assert chunk_index(session, private, None) == {
        "chunks": [], "next": None, "cache_epoch": CACHE_EPOCH
    }
    org.share_map = True
    session.add(org)
    session.commit()
    shared = read_chunks(session, get_scope(session, member, 1), [request])[0]
    assert shared["revision"] != before["revision"]
    assert shared["blocks"][0]["name"] == BLOCK["name"]


def test_chunk_index_pages_across_the_map_and_keeps_deletion_revisions(
    client, monkeypatch
):
    monkeypatch.setattr("app.services.terrain.INDEX_PAGE_SIZE", 2)
    for x in (-32, -16, 1600):
        assert client.post("/api/v1/blocks/", json={**BLOCK, "x": x}).status_code == 201
    path = "/api/v1/blocks/chunk-index"
    first = client.get(path).json()
    assert [chunk["x"] for chunk in first["chunks"]] == [-2, -1]
    assert first["next"] == "-1,4,-2"
    far = client.get(path, params={"after": first["next"]}).json()
    assert far["next"] is None and [chunk["x"] for chunk in far["chunks"]] == [100]

    assert client.delete("/api/v1/blocks/1600/64/-17").status_code == 204
    changed = client.get(path, params={"after": first["next"]}).json()
    assert changed["chunks"][0]["revision"] != far["chunks"][0]["revision"]
    response = client.post("/api/v1/blocks/chunks", json={"chunks": far["chunks"]})
    assert response.status_code == 200 and response.json()["chunks"][0]["blocks"] == []


def test_terrain_stream_sends_section_versions_instead_of_blocks(client):
    with client.websocket_connect("/client/ws?world_id=1&terrain=true") as stream:
        initial = stream.receive_json()
        assert initial["message"] == "devices"
        assert initial["data"]["terrain"] and "blocks" not in initial["data"]
        stream.send_json({"generation": 1, "chunks": [CHUNK]})
        first = stream.receive_json()
        assert first["message"] == "terrain"
        assert first["data"]["generation"] == 1
        assert first["data"]["cache_epoch"] == CACHE_EPOCH
        assert client.post("/api/v1/blocks/", json=BLOCK).status_code == 201
        client.portal.call(
            client_events.publish_batch,
            "block",
            [
                {
                    **BLOCK,
                    "org_id": 1,
                    "owner_id": 1,
                    "world_id": 1,
                    "dimension": "minecraft:overworld",
                }
            ],
        )
        after = stream.receive_json()
        assert after["message"] == "terrain"
        changed = after["data"]["chunks"]
        assert len(changed) == 1 and changed != first["data"]["chunks"]
        assert {axis: changed[0][axis] for axis in CHUNK} == CHUNK


def test_observed_air_ordinals_are_optional_and_use_local_negative_coordinates(client):
    cells = [
        (-16, -16, -16, "minecraft:air"),
        (-15, -16, -16, "minecraft:cave_air"),
        (-16, -15, -16, "minecraft:void_air"),
        (-16, -16, -15, "minecraft:stone"),
    ]
    for x, y, z, name in cells:
        assert client.post("/api/v1/blocks/", json=dict(x=x, y=y, z=z, name=name)).status_code == 201
    response = client.post("/api/v1/blocks/chunks", json={"chunks": [{"x": -1, "y": -1, "z": -1}]})
    section = response.json()["chunks"][0]
    assert set(section["air"]) == {0, 1, 16}
    assert len(section["air"]) == 3
    assert [row["name"] for row in section["blocks"]] == ["minecraft:stone"]
    assert "air" not in fetch(client)[0]  # An unmapped section is not air.


def test_air_uses_same_shared_and_private_winners_as_blocks(client, session):
    from app.models.blocks import Block

    org = session.get(Organisation, 1)
    member = User(org_id=1, username="air-viewer", password_hash="fixture", role="member")
    session.add(member)
    session.commit()
    shared = dict(org_id=1, world_id=1, y=64, z=0)
    session.add_all([
        Block(**shared, owner_id=1, x=0, name="minecraft:air"),
        Block(**shared, owner_id=1, x=1, name="minecraft:stone"),
    ])
    session.commit()
    session.add_all([
        Block(**shared, owner_id=member.id, x=0, name="minecraft:stone"),
        Block(**shared, owner_id=member.id, x=1, name="minecraft:void_air"),
    ])
    session.commit()
    request = ChunkRead(x=0, y=4, z=0)
    # Private member's rows win only within that member's map.
    org.share_map = False
    session.add(org)
    session.commit()
    private = read_chunks(session, get_scope(session, member, 1), [request])[0]
    assert private["air"] == [1] and [row["x"] for row in private["blocks"]] == [0]
    org.share_map = True
    session.add(org)
    session.commit()
    merged = read_chunks(session, get_scope(session, member, 1), [request])[0]
    assert merged["air"] == [1] and [row["x"] for row in merged["blocks"]] == [0]
    # A still-newer shared solid suppresses the earlier air, rather than
    # producing both an air ordinal and a block at the same cell.
    session.add(Block(**shared, owner_id=1, x=2, name="minecraft:cave_air"))
    session.commit()
    session.add(Block(**shared, owner_id=member.id, x=2, name="minecraft:dirt"))
    session.commit()
    merged = read_chunks(session, get_scope(session, member, 1), [request])[0]
    assert merged["air"] == [1] and {row["x"] for row in merged["blocks"]} == {0, 2}
