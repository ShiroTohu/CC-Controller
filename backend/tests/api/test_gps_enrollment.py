from sqlmodel import Session
from app.core.database import get_engine
from app.models.computers import Computer
import pytest


@pytest.mark.parametrize(
    "role,point",
    [
        ("center", (100, 70, 100)),
        ("east", (108, 70, 100)),
        ("south", (100, 70, 108)),
        ("above", (100, 78, 100)),
    ],
)
def test_enrollment_persists_validated_gps_constellation(client, session, role, point):
    key = client.post("/api/v1/enrollment-keys", json={"world_id": 1}).json()["key"]
    body = {
        "key": key,
        "minecraft_id": 42,
        "device_type": "gps",
        "x": point[0],
        "y": point[1],
        "z": point[2],
        "direction": "north",
        "gps_layout": {"center": {"x": 100, "y": 70, "z": 100}, "role": role},
    }
    wrong = client.post("/api/v1/auth/device/enroll", json={**body, "x": point[0] + 1})
    assert wrong.status_code == 422
    response = client.post("/api/v1/auth/device/enroll", json=body)
    assert response.status_code == 200, response.text
    from app.services.telemetry_service import serialize_computer

    row = session.get(Computer, response.json()["device_id"])
    serialized = serialize_computer(session, row)
    assert (
        serialized["gps_center"] == {"x": 100, "y": 70, "z": 100}
        and serialized["gps_role"] == role
    )


def test_existing_gps_host_can_join_constellation_without_reenrollment(client, session):
    from tests.auth_helpers import Computer as OwnedComputer

    session.add(OwnedComputer(id=90, type="gps", x=108, y=70, z=100))
    session.commit()
    url = "/api/v1/computers/90/gps-layout?world_id=1&dimension=minecraft:overworld"
    layout = {"center": {"x": 100, "y": 70, "z": 100}, "role": "east"}
    response = client.post(url, json=layout)
    assert response.status_code == 200, response.text
    assert response.json()["gps_role"] == "east"
    assert client.post(url, json={**layout, "role": "above"}).status_code == 409


def test_gps_host_enrolls_in_the_key_scope_and_reports_presence(client):
    issued = client.post(
        "/api/v1/enrollment-keys",
        json={"world_id": 1, "dimension": "minecraft:overworld"},
    )
    assert issued.status_code == 200
    body = {
        "key": issued.json()["key"],
        "minecraft_id": 42,
        "device_type": "gps",
        "x": 100,
        "y": 70,
        "z": 100,
        "direction": "north",
    }
    response = client.post("/api/v1/auth/device/enroll", json=body)
    assert response.status_code == 200, response.text
    identity = response.json()
    with Session(get_engine()) as session:
        row = session.get(Computer, identity["device_id"])
        assert row.type == "gps" and row.owner_id == 1 and row.world_id == 1
    assert client.post("/api/v1/auth/device/enroll", json=body).status_code == 400
    with client.websocket_connect(
        "/computer/ws", headers={"Authorization": "Bearer " + identity["credential"]}
    ) as socket:
        socket.send_json(
            {
                "message": "register",
                "data": {
                    "x": 100,
                    "y": 70,
                    "z": 100,
                    "direction": "north",
                    "type": "gps",
                    "label": "GPS north",
                },
            }
        )
        registered = socket.receive_json()
        assert registered["data"]["type"] == "gps" and registered["data"]["online"]
        socket.send_json(
            {
                "message": "heartbeat",
                "data": {"x": 100, "y": 70, "z": 100, "direction": "north"},
            }
        )
        assert socket.receive_json()["message"] == "heartbeat"
