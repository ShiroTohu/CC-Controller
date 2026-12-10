from copy import deepcopy
import json
import pytest
from sqlmodel import select

from app.models.auth import Organisation, User, World
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.exploration import ExplorationJob, PathfindingJob
from app.models.explorer_folder import ExplorerFolder, ExplorerFolderJob
from app.core.security import policy
from app.schemas.world_backup import BackupImport
from app.services import world_backup
from tests.conftest import TEST_HASH, TEST_PASSWORD

URL = "/api/v1/world-backups"
DIM = "minecraft:overworld"


def archive(world_id=9):
    return {
        "format": "cc-controller-world-backup",
        "scope": "account-world-dimension",
        "version": 1,
        "exported_at": "2026-11-28T00:00:00Z",
        "world": {"id": world_id, "name": "Restored world"},
        "dimension": DIM,
        "blocks": [
            {"x": 1, "y": 64, "z": 2, "name": "minecraft:stone", "direction": None}
        ],
        "folders": [{"name": "Mining"}],
    }


def block(
    session, *, owner=1, world=1, dimension=DIM, x=0, name="minecraft:dirt", org=1
):
    row = Block(
        owner_id=owner,
        org_id=org,
        world_id=world,
        dimension=dimension,
        x=x,
        y=64,
        z=0,
        name=name,
    )
    session.add(row)
    session.commit()
    return row


def folder(session, *, owner=1, world=1, dimension=DIM, name="Old folder", org=1):
    row = ExplorerFolder(
        owner_id=owner,
        org_id=org,
        world_id=world,
        dimension=dimension,
        name=name,
        name_key=name.casefold(),
    )
    session.add(row)
    session.commit()
    return row


def login(client, username):
    assert (
        client.post(
            "/api/v1/auth/login", json={"username": username, "password": TEST_PASSWORD}
        ).status_code
        == 200
    )
    client.headers["X-CSRF-Token"] = client.cookies["cc_csrf"]


def preview(client, data):
    response = client.post(URL + "/preview", json={"backup": data})
    assert response.status_code == 200, response.text
    return response.json()


def test_export_is_private_complete_portable_and_excludes_credentials(client, session):
    block(session)
    folder(session)
    session.add(
        User(id=2, org_id=1, username="member", password_hash=TEST_HASH, role="member")
    )
    session.commit()
    block(session, owner=2, x=3)
    folder(session, owner=2, name="Private colleague")
    block(session, dimension="minecraft:the_nether", x=4)
    response = client.get(URL + f"/export?world_id=1&dimension={DIM}")
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["format"] == "cc-controller-world-backup" and data["world"] == {
        "id": 1,
        "name": "Test world",
    }
    assert data["folders"] == [{"name": "Old folder"}] and len(data["blocks"]) == 1
    assert set(data["blocks"][0]) == {"x", "y", "z", "name", "direction"}
    assert (
        "attachment" in response.headers["Content-Disposition"]
        and "no-store" in response.headers["Cache-Control"]
    )
    assert set(data) == {
        "format",
        "scope",
        "version",
        "exported_at",
        "world",
        "dimension",
        "blocks",
        "folders",
    }
    assert "Private colleague" not in response.text and TEST_HASH not in response.text
    assert client.get(URL + "/export?world_id=999").status_code == 404
    # A downloaded file is immediately accepted by the import preview parser.
    assert preview(client, data)["exists"] is True


def test_restore_creates_separate_world_and_remaps_all_ownership(client, session):
    old = block(session)
    old_folder = folder(session)
    data = archive()
    plan = preview(client, data)
    assert plan["exists"] is False and plan["blocks"] == plan["folders"] == 1
    assert len(session.exec(select(World)).all()) == 1, (
        "Preview must not create a world"
    )
    result = client.post(URL + "/import", json={"backup": data})
    assert result.status_code == 200, result.text
    target = result.json()["world_id"]
    assert target != 1 and session.get(World, target).org_id == 1
    restored = session.exec(select(Block).where(Block.world_id == target)).one()
    assert (
        restored.owner_id == restored.org_id == 1 and restored.name == "minecraft:stone"
    )
    assert (
        session.exec(select(ExplorerFolder).where(ExplorerFolder.world_id == target))
        .one()
        .name
        == "Mining"
    )
    assert (
        session.get(Block, old.id) is not None
        and session.get(ExplorerFolder, old_folder.id) is not None
    )
    assert session.exec(select(Computer).where(Computer.world_id == target)).all() == []


def test_matching_world_requires_explicit_current_confirmation(client, session):
    block(session)
    folder(session)
    data = archive(1)
    response = client.post(URL + "/import", json={"backup": data})
    assert response.status_code == 409
    assert session.exec(select(Block)).one().name == "minecraft:dirt"
    plan = preview(client, data)
    assert (
        plan["world_name"] == "Test world"
        and plan["existing_blocks"] == plan["existing_folders"] == 1
    )
    assert (
        client.post(
            URL + "/import", json={"backup": data, "overwrite": True}
        ).status_code
        == 409
    )
    response = client.post(
        URL + "/import",
        json={"backup": data, "overwrite": True, "expected_revision": plan["revision"]},
    )
    assert response.status_code == 200, response.text
    assert response.json()["world_id"] == 1 and response.json()["overwritten"] is True
    assert session.get(World, 1).name == "Test world", (
        "Overwrite must not rename the shared world"
    )
    assert session.exec(select(Block)).one().name == "minecraft:stone"
    assert session.exec(select(ExplorerFolder)).one().name == "Mining"


def test_overwrite_preserves_other_users_dimensions_devices_and_jobs(client, session):
    block(session)
    folder(session)
    session.add(
        User(id=2, org_id=1, username="member", password_hash=TEST_HASH, role="member")
    )
    session.commit()
    other = block(session, owner=2, x=3)
    other_folder = folder(session, owner=2, name="Other owner")
    nether = block(session, dimension="minecraft:the_nether", x=4)
    nether_folder = folder(session, dimension="minecraft:the_nether", name="Nether")
    session.add(
        Computer(
            id=73, owner_id=1, org_id=1, world_id=1, dimension=DIM, x=10, y=64, z=10
        )
    )
    session.add(
        ExplorationJob(
            computer_id=73,
            owner_id=1,
            org_id=1,
            world_id=1,
            dimension=DIM,
            home_x=10,
            home_y=64,
            home_z=10,
            steps=7,
        )
    )
    session.commit()
    data = archive(1)
    plan = preview(client, data)
    response = client.post(
        URL + "/import",
        json={"backup": data, "overwrite": True, "expected_revision": plan["revision"]},
    )
    assert response.status_code == 200, response.text
    for model, row in [
        (Block, other),
        (Block, nether),
        (ExplorerFolder, other_folder),
        (ExplorerFolder, nether_folder),
    ]:
        assert session.get(model, row.id) is not None
    assert (
        session.get(Computer, 73).x == 10 and session.get(ExplorationJob, 73).steps == 7
    )


def test_changed_target_invalidates_preview_without_deleting_anything(client, session):
    old = block(session)
    folder(session)
    data = archive(1)
    plan = preview(client, data)
    old.name = "minecraft:gold_block"
    session.add(old)
    session.commit()
    response = client.post(
        URL + "/import",
        json={"backup": data, "overwrite": True, "expected_revision": plan["revision"]},
    )
    assert response.status_code == 409 and "changed" in response.text
    assert session.exec(select(Block)).one().name == "minecraft:gold_block"
    assert session.exec(select(ExplorerFolder)).one().name == "Old folder"


def test_overwrite_detects_job_moves_and_resets_placement_without_deleting_jobs(client, session):
    old_folder = folder(session)
    job = client.post("/api/v1/exploration/jobs", json={"name": "Survey"}).json()
    data = archive(1)
    before = preview(client, data)
    moved = client.post(
        f"/api/v1/explorer/folders/move?world_id=1&dimension={DIM}",
        json={"folder_id": old_folder.id, "jobs": [{"kind": "pathfinding", "id": job["id"]}]},
    )
    assert moved.status_code == 200, moved.text
    conflict = client.post(
        URL + "/import",
        json={"backup": data, "overwrite": True, "expected_revision": before["revision"]},
    )
    assert conflict.status_code == 409
    after = preview(client, data)
    assert after["existing_folder_assignments"] == 1
    restored = client.post(
        URL + "/import",
        json={"backup": data, "overwrite": True, "expected_revision": after["revision"]},
    )
    assert restored.status_code == 200, restored.text
    assert session.exec(select(ExplorerFolderJob)).all() == []
    assert session.get(PathfindingJob, job["id"]).name == "Survey"


def test_collision_can_be_restored_as_copy_instead_of_overwritten(client, session):
    block(session)
    folder(session)
    data = archive(1)
    plan = preview(client, data)
    response = client.post(
        URL + "/import",
        json={"backup": data, "as_new": True, "expected_revision": plan["revision"]},
    )
    assert response.status_code == 200, response.text
    assert response.json()["world_id"] != 1 and response.json()["overwritten"] is False
    assert (
        session.exec(select(Block).where(Block.world_id == 1)).one().name
        == "minecraft:dirt"
    )


def test_foreign_world_ids_are_never_overwritten_or_disclosed(client, session):
    session.add(Organisation(id=2, name="Foreign"))
    session.add(World(id=9, org_id=2, name="Secret foreign world"))
    session.commit()
    foreign = block(session, org=2, world=9)
    data = archive(9)
    plan = preview(client, data)
    assert plan["exists"] is False and plan["world_name"] == "Restored world"
    assert "Secret" not in json.dumps(plan)
    response = client.post(URL + "/import", json={"backup": data})
    assert response.status_code == 200, response.text
    assert response.json()["world_id"] != 9 and session.get(World, 9).org_id == 2
    assert session.get(Block, foreign.id) is not None
    assert client.get(URL + "/export?world_id=9").status_code == 404


def test_member_cannot_create_world_but_can_restore_own_data_in_existing_world(
    client, session
):
    session.add(
        User(id=2, org_id=1, username="member", password_hash=TEST_HASH, role="member")
    )
    session.commit()
    admin_block = block(session)
    login(client, "member")
    assert client.post(URL + "/preview", json={"backup": archive()}).status_code == 403
    assert client.post(URL + "/import", json={"backup": archive()}).status_code == 403
    data = archive(1)
    plan = preview(client, data)
    assert plan["can_create_world"] is False
    response = client.post(
        URL + "/import",
        json={"backup": data, "overwrite": True, "expected_revision": plan["revision"]},
    )
    assert response.status_code == 200, response.text
    assert session.get(Block, admin_block.id) is not None
    assert (
        session.exec(select(Block).where(Block.owner_id == 2)).one().name
        == "minecraft:stone"
    )


def test_quota_validation_precedes_any_replacement(client, session):
    block(session)
    folder(session)
    config = policy(session)
    config.blocks_per_user = 1
    session.add(config)
    session.commit()
    data = archive(1)
    data["blocks"].append({"x": 2, "y": 64, "z": 2, "name": "minecraft:stone"})
    assert client.post(URL + "/preview", json={"backup": data}).status_code == 409
    assert (
        client.post(
            URL + "/import",
            json={"backup": data, "overwrite": True, "expected_revision": "a" * 64},
        ).status_code
        == 409
    )
    assert session.exec(select(Block)).one().name == "minecraft:dirt"
    assert session.exec(select(ExplorerFolder)).one().name == "Old folder"


@pytest.mark.parametrize("limit", ["blocks_per_user", "blocks_per_org"])
def test_overwrite_and_copy_use_different_quota_accounting(client, session, limit):
    block(session)
    config = policy(session)
    setattr(config, limit, 1)
    session.add(config)
    session.commit()
    data = archive(1)
    plan = preview(client, data)
    assert (
        client.post(URL + "/import", json={"backup": data, "as_new": True}).status_code
        == 409
    )
    response = client.post(
        URL + "/import",
        json={"backup": data, "overwrite": True, "expected_revision": plan["revision"]},
    )
    assert response.status_code == 200, response.text


def test_block_collision_with_enrolled_device_requires_a_copy(client, session):
    session.add(
        Computer(id=73, owner_id=1, org_id=1, world_id=1, dimension=DIM, x=1, y=64, z=2)
    )
    session.commit()
    data = archive(1)
    plan = preview(client, data)
    assert (
        client.post(
            URL + "/import",
            json={
                "backup": data,
                "overwrite": True,
                "expected_revision": plan["revision"],
            },
        ).status_code
        == 409
    )
    response = client.post(URL + "/import", json={"backup": data, "as_new": True})
    assert response.status_code == 200 and session.get(Computer, 73) is not None


@pytest.mark.parametrize(
    "change",
    [
        lambda a: a.update(version=2),
        lambda a: a.update(version=True),
        lambda a: a.pop("format"),
        lambda a: a.update(scope="all-users"),
        lambda a: a.update(password="secret"),
        lambda a: a["world"].update(id=-1),
        lambda a: a["world"].update(org_id=2),
        lambda a: a.update(dimension="invalid"),
        lambda a: a["blocks"][0].update(owner_id=2),
        lambda a: a["blocks"][0].update(x=True),
        lambda a: a["blocks"][0].update(y=321),
        lambda a: a["blocks"].append(deepcopy(a["blocks"][0])),
        lambda a: a["folders"].append({"name": "Ｍｉｎｉｎｇ"}),
        lambda a: a["folders"][0].update(name="bad\x00name"),
        lambda a: a.update(folders=[{"name": str(i)} for i in range(101)]),
    ],
)
def test_invalid_archives_cannot_change_stored_data(client, session, change):
    block(session)
    folder(session)
    data = archive(1)
    change(data)
    assert client.post(URL + "/preview", json={"backup": data}).status_code == 422
    assert client.post(URL + "/import", json={"backup": data}).status_code == 422
    assert session.exec(select(Block)).one().name == "minecraft:dirt"
    assert session.exec(select(ExplorerFolder)).one().name == "Old folder"


def test_csrf_and_anonymous_access(client, session):
    client.headers["X-CSRF-Token"] = "wrong"
    for endpoint in ("/preview", "/import"):
        assert (
            client.post(URL + endpoint, json={"backup": archive()}).status_code == 403
        )


def test_anonymous_cannot_export_preview_or_import(anonymous_client):
    assert anonymous_client.get(URL + "/export?world_id=1").status_code == 401
    for endpoint in ("/preview", "/import"):
        assert (
            anonymous_client.post(
                URL + endpoint, json={"backup": archive()}
            ).status_code
            == 401
        )


def test_export_refuses_partial_backup_and_import_bounds_body_size(
    client, session, monkeypatch
):
    block(session)
    block(session, x=2)
    monkeypatch.setattr(world_backup, "MAX_BACKUP_BLOCKS", 1)
    assert client.get(URL + "/export?world_id=1").status_code == 413
    monkeypatch.setattr("app.api.v1.endpoints.world_backups.MAX_BACKUP_BYTES", 20)
    assert (
        client.post(
            URL + "/preview",
            content=b"x" * 4200,
            headers={"Content-Type": "application/json"},
        ).status_code
        == 413
    )
    assert len(session.exec(select(Block)).all()) == 2


def test_restore_rolls_back_all_changes_on_write_failure(client, session, monkeypatch):
    block(session)
    folder(session)
    data = archive(1)
    plan = preview(client, data)
    request = BackupImport.model_validate_json(
        json.dumps(
            {"backup": data, "overwrite": True, "expected_revision": plan["revision"]}
        )
    )
    original = session.execute

    def fail_insert(statement, *args, **kwargs):
        if getattr(statement, "is_insert", False):
            raise RuntimeError("Synthetic insert failure")
        return original(statement, *args, **kwargs)

    monkeypatch.setattr(session, "execute", fail_insert)
    with pytest.raises(RuntimeError):
        world_backup.restore_world(session, session.get(User, 1), request, lambda: None)
    assert session.exec(select(Block)).one().name == "minecraft:dirt"
    assert session.exec(select(ExplorerFolder)).one().name == "Old folder"


def test_world_limit_is_enforced_before_new_world_import(client, session):
    for i in range(2, 101):
        session.add(World(id=i, org_id=1, name=f"World {i}"))
    session.commit()
    assert (
        client.post(URL + "/import", json={"backup": archive(999)}).status_code == 409
    )
    assert len(session.exec(select(World)).all()) == 100


def test_manual_properties_backup_roundtrip_is_separate_and_revisions_are_fresh(client):
    path = "/api/v1/blocks/1/64/2"
    assert client.post("/api/v1/blocks/", json={
        "x": 1, "y": 64, "z": 2, "name": "minecraft:oak_slab", "state": {"type": "bottom"},
    }).status_code == 201
    old = client.get(path).json()
    edited = client.patch(path + "/properties", json={
        "expected_revision": old["state_revision"], "properties": {"type": "top"},
    }).json()
    data = client.get(URL + "/export?world_id=1").json()
    saved = data["blocks"][0]
    assert saved["state"] == {"type": "bottom"}
    assert saved["manual_state"] == {"type": "top"}
    assert "state_revision" not in saved and "editable" not in saved
    plan = preview(client, data)
    restored = client.post(URL + "/import", json={
        "backup": data, "overwrite": True, "expected_revision": plan["revision"],
    })
    assert restored.status_code == 200, restored.text
    details = client.get(path).json()
    assert details["state"] == saved["state"]
    assert details["manual_state"] == saved["manual_state"]
    assert details["state_revision"] != edited["state_revision"]
    assert client.patch(path + "/properties", json={
        "expected_revision": edited["state_revision"], "properties": {"type": "double"},
    }).status_code == 409


def test_manual_change_invalidates_backup_preview(client):
    path = "/api/v1/blocks/1/64/2"
    client.post("/api/v1/blocks/", json={
        "x": 1, "y": 64, "z": 2, "name": "minecraft:oak_slab",
    })
    data = client.get(URL + "/export?world_id=1").json()
    plan = preview(client, data)
    details = client.get(path).json()
    assert client.patch(path + "/properties", json={
        "expected_revision": details["state_revision"], "properties": {"type": "top"},
    }).status_code == 200
    assert client.post(URL + "/import", json={
        "backup": data, "overwrite": True, "expected_revision": plan["revision"],
    }).status_code == 409
    assert client.get(path).json()["manual_state"] == {"type": "top"}


@pytest.mark.parametrize("values", [
    {"state_revision": "a" * 32},
    {"manual_state": {"type": "invalid"}},
    {"manual_state": {"Bad Key": True}},
    {"manual_state": {"type": []}},
    {"manual_state": {"type": 1.5}},
])
def test_backup_manual_properties_are_strict_and_do_not_accept_revisions(client, values):
    data = archive()
    data["blocks"][0]["name"] = "minecraft:oak_slab"
    data["blocks"][0].update(values)
    assert client.post(URL + "/preview", json={"backup": data}).status_code == 422
