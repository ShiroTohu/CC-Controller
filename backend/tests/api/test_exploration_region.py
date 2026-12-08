from app.models.auth import Organisation, User
from app.models.blocks import Block
from app.models.exploration import ExplorationRegion
from tests.api.test_server_exploration import POSE, device, payload, call

REGION_PATH = "/api/v1/exploration/81/region"


def region(x0=1, x1=2):
    return {"runs": [{"y": 63, "z": 0, "min_x": x0, "max_x": x1}]}


def scoped_ready(client, headers):
    initial = call(client, headers, payload(region_protocol=1))
    assert initial["needs_import"]
    return call(client, headers, payload("import", 1, final=True, region_protocol=1))


def step(client, headers, sequence, pose=POSE, observations=(), success=True):
    return call(client, headers, payload(
        "step", sequence, region_protocol=1, pose=pose,
        result={"command_id": sequence - 1, "success": success, "observations": observations},
    ))


def test_exact_targets_entry_return_and_legacy_compatibility(client, session):
    headers = device(session)
    assert client.get(REGION_PATH).json() == {"region": None, "supports_cube_bounds": True}
    assert client.put(REGION_PATH, json={"region": region()}).status_code == 200
    # A controller that ignores the target list must not execute a scoped run.
    assert client.post("/api/v1/device/exploration", headers=headers, json=payload()).status_code == 409
    ready = scoped_ready(client, headers)
    assert ready["command"]["kind"] == "survey"
    assert ready["command"]["scan_targets"] == [{"x": 1, "y": 63, "z": 0}]
    assert client.put(REGION_PATH, json={"region": None}).status_code == 409
    # Unknown outside the exact mask does not become a scan/search target.
    moved = step(client, headers, 2, observations=[
        {"x": 1, "y": 63, "z": 0, "name": "minecraft:air"}
    ])
    assert moved["command"]["target"] == {"x": 1, "y": 63, "z": 0}
    assert moved["command"]["scan_targets"] == [{"x": 2, "y": 63, "z": 0}]
    # Finding solid terrain completes that frontier; travel home is outside mask.
    returned = step(client, headers, 3, {**POSE, "x": 1}, observations=[
        {"x": 2, "y": 63, "z": 0, "name": "minecraft:stone"}
    ])
    assert returned["status"] == "returning"
    assert returned["command"]["target"] == {key: POSE[key] for key in ("x", "y", "z")}
    assert returned["command"]["scan_targets"] == []
    done = step(client, headers, 4)
    assert done["status"] == "completed" and done["command"] is None
    assert client.put(REGION_PATH, json={"region": None}).status_code == 200
    session.expire_all()
    assert session.get(ExplorationRegion, 81) is None
    # No region retains the old survey behavior and does not require protocol 1.
    legacy = call(client, headers, payload(run="legacy-run"))
    assert legacy["command"]["kind"] == "survey"
    assert "scan_targets" not in legacy["command"]


def test_scoped_observations_cannot_upload_outside_targets(client, session):
    headers = device(session)
    client.put(REGION_PATH, json={"region": region()})
    scoped_ready(client, headers)
    data = payload("step", 2, region_protocol=1, result={
        "command_id": 1, "success": True,
        "observations": [{"x": -1, "y": 63, "z": 0, "name": "minecraft:air"}],
    })
    assert client.post("/api/v1/device/exploration", headers=headers, json=data).status_code == 422
    scan = {"run": "run-1", "center": {"x": 0, "y": 63, "z": 0}, "radius": 1,
            "observations": [{"x": 1, "y": 63, "z": 0, "name": "minecraft:stone"}]}
    assert client.post("/api/v1/device/exploration/scan", headers=headers, json=scan).status_code == 409


def test_region_is_scoped_and_control_authorized(client, session):
    device(session)
    assert client.put(REGION_PATH + "?dimension=minecraft:the_nether", json={"region": region()}).status_code == 404
    owner = session.get(User, 1)
    owner.role = "member"
    session.add(owner)
    session.add(User(id=2, org_id=1, username="other", password_hash=owner.password_hash))
    from app.models.computers import Computer
    computer = session.get(Computer, 81)
    computer.owner_id = 2
    session.add(computer)
    org = session.get(Organisation, 1)
    org.share_turtles = True
    org.share_control = False
    session.add(org)
    session.commit()
    assert client.put(REGION_PATH, json={"region": region()}).status_code == 403
    assert client.post("/api/v1/exploration/81/fill", json=gap_data()).status_code == 403


def gap_data():
    return {"seed": {"x": 10, "y": 63, "z": 0},
            "lower": {"x": 8, "y": 61, "z": -2},
            "upper": {"x": 12, "y": 65, "z": 2}}


def test_fill_accepts_diagonal_touching_shell_and_excludes_known_air(client, session):
    device(session)
    # Six solid neighbors touch each other diagonally, not face-to-face.
    for dx, dy, dz in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)):
        session.add(Block(org_id=1, owner_id=1, world_id=1, x=10+dx, y=63+dy, z=dz, name="minecraft:stone"))
    session.commit()
    path = "/api/v1/exploration/81/fill"
    response = client.post(path, json=gap_data())
    assert response.status_code == 200, response.text
    assert response.json() == {"region": {"runs": [{"y": 63, "z": 0, "min_x": 10, "max_x": 10}]}}
    # The same seed observed as air is not unexplored.
    session.add(Block(org_id=1, owner_id=1, world_id=1, x=10, y=63, z=0, name="minecraft:air"))
    session.commit()
    assert client.post(path, json=gap_data()).status_code == 422


def test_fill_is_bounded_and_does_not_silently_clip_an_open_gap(client, session):
    device(session)
    path = "/api/v1/exploration/81/fill"
    assert client.post(path, json=gap_data()).status_code == 422
    oversized = gap_data() | {"upper": {"x": 120, "y": 319, "z": 120}}
    assert client.post(path, json=oversized).status_code == 422
    assert client.put(REGION_PATH, json={"region": {"runs": []}}).status_code == 422
    assert client.put(REGION_PATH, json={"region": region(2, 1)}).status_code == 422


def test_deleting_turtle_removes_its_saved_exploration_region(client, session):
    device(session)
    assert client.put(REGION_PATH, json={"region": region()}).status_code == 200
    assert client.delete("/api/v1/computers/81").status_code == 204
    session.expire_all()
    assert session.get(ExplorationRegion, 81) is None
