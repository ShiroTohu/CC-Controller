from time import time
import pytest
from app.models.gps_host import GPSHost, GPSSetup
from app.models.computers import Computer
from app.services.gps_setup import desired_config, acknowledge_config
from app.websockets.manager import computer_manager
from tests.auth_helpers import Computer as OwnedComputer


@pytest.fixture
def constellation(session, monkeypatch):
    setup = GPSSetup(
        id="a" * 32,
        owner_id=1,
        org_id=1,
        world_id=1,
        dimension="minecraft:overworld",
        center_x=100,
        center_y=70,
        center_z=100,
        expires_at=time() + 7200,
    )
    session.add(setup)
    for index, (role, x, y, z) in enumerate(
        [
            ("center", 100, 70, 100),
            ("east", 108, 70, 100),
            ("south", 100, 70, 108),
            ("above", 100, 78, 100),
        ]
    ):
        row = OwnedComputer(id=101 + index, type="gps", x=x, y=y, z=z, online=True)
        session.add(row)
        session.flush()
        session.add(
            GPSHost(
                computer_id=row.id,
                center_x=100,
                center_y=70,
                center_z=100,
                role=role,
                setup_id=setup.id,
            )
        )
    session.commit()
    sent = []

    class Socket:
        async def send_json(self, packet):
            sent.append(packet)

    monkeypatch.setattr(computer_manager, "get_connection", lambda _: Socket())
    monkeypatch.setattr(
        computer_manager, "program_info", lambda _: {"gps_config_control": True}
    )
    return setup, sent


def test_confirm_rotation_is_durable_and_acknowledged(client, session, constellation):
    setup, sent = constellation
    url = "/api/v1/computers/101/gps-rotation?world_id=1"
    assert desired_config(session, 102) is None, (
        "No broadcasts before first confirmation"
    )
    result = client.post(url, json={"rotation": 90, "expected_revision": 0})
    assert result.status_code == 200, result.text
    assert len(sent) == 4
    session.expire_all()
    east = session.get(Computer, 102)
    assert (east.x, east.y, east.z) == (100, 70, 108), (
        "Rotation can reuse another host’s old position"
    )
    config = desired_config(session, 102)
    assert config["revision"] == 1 and config["layout"]["rotation"] == 90
    assert (
        client.post(url, json={"rotation": 180, "expected_revision": 0}).status_code
        == 409
    )
    assert (
        client.post(url, json={"rotation": 180, "expected_revision": 1}).status_code
        == 409
    )
    for id in range(101, 105):
        acknowledge_config(session, id, setup.id, 1)
    assert desired_config(session, 102) is None
    from app.core.rate_limits import rate_limits

    rate_limits.buckets.clear()
    assert (
        client.post(url, json={"rotation": 180, "expected_revision": 1}).status_code
        == 200
    )
    session.expire_all()
    assert session.get(Computer, 102).x == 92
    with pytest.raises(ValueError):
        acknowledge_config(session, 102, setup.id, 1)


def test_rotation_requires_all_hosts_and_support(
    client, session, constellation, monkeypatch
):
    monkeypatch.setattr(
        computer_manager, "program_info", lambda _: {"gps_config_control": False}
    )
    result = client.post(
        "/api/v1/computers/101/gps-rotation?world_id=1",
        json={"rotation": 90, "expected_revision": 0},
    )
    assert result.status_code == 409
    session.expire_all()
    assert session.get(Computer, 102).x == 108
    assert session.get(GPSSetup, "a" * 32).revision == 0
