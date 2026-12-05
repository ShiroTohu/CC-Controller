from app.models.blocks import Block
from app.models.computers import Computer as ComputerModel
from tests.auth_helpers import Computer

URL = "/api/v1/computers/77/route-preview?world_id=1&dimension=minecraft:overworld"


def seed(session):
    session.add(Computer(id=77, x=0, y=63, z=0, type="turtle", direction="north"))
    for x, z in [(1, 0), (2, 0), (2, 1)]:
        session.add(
            Block(
                org_id=1, owner_id=1, world_id=1, x=x, y=63, z=z, name="minecraft:air"
            )
        )
    session.commit()


def test_route_visits_ordered_waypoints_without_modifying_map(client, session):
    seed(session)
    result = client.post(
        URL, json={"waypoints": [{"x": 2, "y": 63, "z": 0}, {"x": 2, "y": 63, "z": 1}]}
    )
    assert result.status_code == 200, result.text
    assert result.json()["unknown"] == [False, False, False, False]
    assert result.json()["path"] == [
        {"x": 0, "y": 63, "z": 0},
        {"x": 1, "y": 63, "z": 0},
        {"x": 2, "y": 63, "z": 0},
        {"x": 2, "y": 63, "z": 1},
    ]
    session.expire_all()
    assert session.get(ComputerModel, 77).x == 0


def test_route_marks_unknown_and_detours_around_occupied_cells(client, session):
    seed(session)
    assert (
        client.post(URL, json={"waypoints": [{"x": 3, "y": 63, "z": 1}]}).status_code
        == 200
    )
    session.add(Computer(id=78, x=1, y=63, z=0, type="turtle"))
    session.commit()
    result = client.post(URL, json={"waypoints": [{"x": 2, "y": 63, "z": 0}]})
    assert result.status_code == 200
    assert {"x": 1, "y": 63, "z": 0} not in result.json()["path"]
    assert any(result.json()["unknown"])


def test_route_replans_around_discovered_block_and_rejects_solid_goal(client, session):
    seed(session)
    target = {"x": 2, "y": 63, "z": 0}
    result = client.post(
        URL, json={"waypoints": [target], "blocked": [{"x": 1, "y": 63, "z": 0}]}
    )
    assert result.status_code == 200
    assert {"x": 1, "y": 63, "z": 0} not in result.json()["path"]
    session.add(
        Block(org_id=1, owner_id=1, world_id=1, x=3, y=63, z=0, name="minecraft:stone")
    )
    session.commit()
    assert (
        client.post(URL, json={"waypoints": [{"x": 3, "y": 63, "z": 0}]}).status_code
        == 409
    )


def test_route_scope_and_input_validation(client, session):
    seed(session)
    assert client.post(
        URL.replace("world_id=1", "world_id=999"),
        json={"waypoints": [{"x": 1, "y": 63, "z": 0}]},
    ).status_code in (403, 404)
    for points in (
        [],
        [{"x": 1, "y": 500, "z": 0}],
        [{"x": 1.5, "y": 63, "z": 0}],
        [{"x": 1, "y": 63, "z": 0}] * 65,
    ):
        assert client.post(URL, json={"waypoints": points}).status_code == 422
