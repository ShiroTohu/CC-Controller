import pytest
from sqlmodel import select
from app.core.database import create_db_and_tables
from app.models.auth import AuditEvent, Organisation, User, World
from app.models.explorer_folder import ExplorerFolder
from tests.conftest import TEST_HASH, TEST_PASSWORD

URL = "/api/v1/explorer/folders?world_id=1&dimension=minecraft:overworld"


def login(client, username):
    assert (
        client.post(
            "/api/v1/auth/login", json={"username": username, "password": TEST_PASSWORD}
        ).status_code
        == 200
    )
    client.headers["X-CSRF-Token"] = client.cookies["cc_csrf"]


def test_create_and_retrieve_account_folder_after_session_change(client, session):
    response = client.post(URL, json={"name": "  Mining  "})
    assert response.status_code == 201, response.text
    folder = response.json()
    assert set(folder) == {"id", "name"} and folder["name"] == "Mining"
    login(client, "admin")
    assert client.get(URL).json() == [folder]
    row = session.get(ExplorerFolder, folder["id"])
    assert row.owner_id == row.org_id == row.world_id == 1
    assert any(
        event.action == "explorer_folder_created"
        for event in session.exec(select(AuditEvent)).all()
    )
    create_db_and_tables()
    create_db_and_tables()
    assert client.get(URL).json() == [folder], (
        "Repeated startup must preserve saved folders"
    )


@pytest.mark.parametrize(
    "name", ["", "   ", "x" * 101, "bad\x00name", "bad\nname", 123]
)
def test_invalid_folder_names_are_rejected(client, name):
    assert client.post(URL, json={"name": name}).status_code == 422


def test_duplicates_are_normalized_and_extra_fields_are_rejected(client):
    assert client.post(URL, json={"name": "Mining"}).status_code == 201
    assert client.post(URL, json={"name": " mining "}).status_code == 409
    assert client.post(URL, json={"name": "Ｍｉｎｉｎｇ"}).status_code == 409
    assert client.post(URL, json={"name": "Other", "owner_id": 2}).status_code == 422
    assert client.post(URL, json={"name": "Other", "parent_id": 1}).status_code == 422


def test_folders_are_account_private_even_when_devices_are_shared(client, session):
    first = client.post(URL, json={"name": "Private"}).json()
    org = session.get(Organisation, 1)
    org.share_turtles = org.share_map = org.share_control = True
    session.add(org)
    session.add(
        User(id=2, org_id=1, username="member", password_hash=TEST_HASH, role="member")
    )
    session.commit()
    login(client, "member")
    assert client.get(URL + "&owner_id=1").json() == []
    second = client.post(URL, json={"name": "Private"})
    assert second.status_code == 201 and second.json()["id"] != first["id"]
    login(client, "admin")
    assert client.get(URL).json() == [first]


def test_folders_are_scoped_to_world_dimension_and_organisation(client, session):
    assert client.post(URL, json={"name": "Overworld"}).status_code == 201
    session.add(World(id=2, org_id=1, name="Second"))
    session.add(Organisation(id=2, name="Foreign"))
    session.add(World(id=3, org_id=2, name="Foreign"))
    session.commit()
    assert client.get(URL.replace("overworld", "the_nether")).json() == []
    assert client.get(URL.replace("world_id=1", "world_id=2")).json() == []
    foreign = URL.replace("world_id=1", "world_id=3")
    assert client.get(foreign).status_code == 404
    assert client.post(foreign, json={"name": "Other"}).status_code == 404


def test_creation_requires_csrf_and_respects_folder_quota(client, monkeypatch):
    client.headers["X-CSRF-Token"] = "wrong"
    assert client.post(URL, json={"name": "Forbidden"}).status_code == 403
    client.headers["X-CSRF-Token"] = client.cookies["cc_csrf"]
    monkeypatch.setattr("app.api.v1.endpoints.explorer_folders.FOLDERS_PER_VIEW", 1)
    assert client.post(URL, json={"name": "One"}).status_code == 201
    assert client.post(URL, json={"name": "Two"}).status_code == 409


def test_anonymous_users_cannot_list_or_create_folders(anonymous_client):
    assert anonymous_client.get(URL).status_code == 401
    assert anonymous_client.post(URL, json={"name": "Folder"}).status_code == 401
