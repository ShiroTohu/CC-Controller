import pytest
from sqlmodel import select

from app.core.database import initialize_schema
from app.core.security import digest
from app.models.auth import DeviceCredential, Organisation, User, World
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.exploration import (
    ExplorationJob,
    ExplorationRegion,
    ExplorationScan,
    ExplorationVisit,
    PathfindingAssignment,
    PathfindingJob,
)
from app.schemas.mining_region import MiningRunRegion
from tests.api.test_exploration_region import gap_data, region, step
from tests.api.test_server_exploration import POSE, call, device, payload

JOBS = "/api/v1/exploration/jobs"
ASSIGNMENT = "/api/v1/exploration/assignment"
DEVICE = "/api/v1/device/exploration"
LIMITS = "/api/v1/exploration/settings"
UNLIMITED = {"exploration_run_minutes": 0, "exploration_cube_cells": 0}


def add_job(client, geometry=None, **options):
    response = client.post(JOBS, json={"name": "Cave survey", "region": geometry, **options})
    assert response.status_code == 201, response.text
    return response.json()


def assign(client, computer_id, job_id):
    return client.put(f"{ASSIGNMENT}/{computer_id}", json={"job_id": job_id})


def test_admin_limits_and_compact_cubes_bigger_than_exact_masks(client, session):
    assert client.get(LIMITS).json() == UNLIMITED
    bounds = {
        "boxes": [
            {
                "lower": {"x": -30_000_000, "y": -64, "z": -30_000_000},
                "upper": {"x": 30_000_000, "y": 319, "z": 30_000_000},
            }
        ]
    }
    oversized = add_job(client)
    path = f"{JOBS}/{oversized['id']}"
    saved = client.patch(path, json={"region": bounds})
    assert saved.status_code == 200, saved.text
    assert saved.json()["region"]["boxes"] == bounds["boxes"]
    assert saved.json()["supports_cube_bounds"]
    assert client.get(JOBS).json()[0]["region"] == saved.json()["region"]

    limited = UNLIMITED | {"exploration_cube_cells": 500}
    assert client.put(LIMITS, json=limited).json() == limited
    assert client.get(LIMITS).json() == limited
    assert client.patch(path, json={"region": bounds}).status_code == 422
    assert client.post(JOBS, json={"region": bounds}).status_code == 422
    assert client.get(JOBS).json()[0]["region"] == saved.json()["region"]
    within_limit = {
        "boxes": [
            {"lower": {"x": 0, "y": 61, "z": 0}, "upper": {"x": 9, "y": 65, "z": 9}}
        ]
    }
    assert add_job(client, within_limit)["region"]["boxes"] == within_limit["boxes"]
    assert client.put(LIMITS, json=UNLIMITED | {"exploration_run_minutes": -1}).status_code == 422

    user = session.get(User, 1)
    user.is_server_admin = False  # Organisation owners cannot change server-wide settings.
    session.add(user)
    session.commit()
    assert client.get(LIMITS).status_code == 403
    assert client.put(LIMITS, json=UNLIMITED).status_code == 403


@pytest.mark.parametrize("mixed_with_cube", [False, True])
def test_save_a_large_exact_region_without_a_block_count_cap(client, mixed_with_cube):
    job = add_job(client)
    mesh = {"runs": [
        {"y": y, "z": z, "min_x": -100_000, "max_x": 100_000}
        for y in range(63, 95) for z in range(32)
    ]}
    selected = {
        "boxes": [{"lower": {"x": 0, "y": 62, "z": 0}, "upper": {"x": 2, "y": 62, "z": 2}}],
        "mesh": mesh,
    } if mixed_with_cube else mesh
    response = client.patch(f"{JOBS}/{job['id']}", json={"region": selected})
    assert response.status_code == 200, response.text
    assert response.json()["region"] == selected
    assert client.get(JOBS).json()[0]["region"] == selected
    assert client.patch(f"{JOBS}/{job['id']}", content=b"x" * (2 * 1024 * 1024 + 1)).status_code == 413


def test_split_moves_only_the_chosen_cube_and_inherits_survey_settings(client, session):
    device(session)
    cubes = [
        {"lower": {"x": x, "y": 63, "z": 0}, "upper": {"x": x + 2, "y": 65, "z": 2}}
        for x in (0, 6)
    ]
    mask = region(15, 16)
    initial = add_job(
        client, {"boxes": cubes, "mesh": mask}, survey_mode="exact", use_geo_scanner=False
    )
    assert assign(client, 81, initial["id"]).status_code == 200
    path = f"{JOBS}/{initial['id']}/split-cube"
    request = {"cube": cubes[1], "expected_boxes": cubes}

    assert client.post(path + "?dimension=minecraft:the_nether", json=request).status_code == 404
    split = client.post(path, json=request)
    assert split.status_code == 201, split.text
    source, destination = client.get(JOBS).json()
    assert source["region"] == {"boxes": [cubes[0]], "mesh": mask}
    assert source["computer_ids"] == [81]
    assert destination == split.json()
    assert destination["region"]["boxes"] == [cubes[1]]
    assert destination["survey_mode"] == "exact"
    assert not destination["use_geo_scanner"] and not destination["active"]
    assert destination["computer_ids"] == []
    assert client.post(path, json=request).status_code == 409
    assert len(client.get(JOBS).json()) == 2


def test_splitting_an_unapplied_cube_keeps_the_applied_region(client):
    initial = add_job(client, region(0, 3))
    cube = {"lower": {"x": 0, "y": 63, "z": 0}, "upper": {"x": 2, "y": 65, "z": 2}}
    assert client.post(
        f"{JOBS}/{initial['id']}/split-cube", json={"cube": cube, "expected_boxes": []}
    ).status_code == 201
    assert client.get(JOBS).json()[0] == initial


@pytest.mark.parametrize("minutes", [0, 1])
def test_exploration_time_limit_returns_home_when_configured(client, session, monkeypatch, minutes):
    clock = [1_000.0]
    monkeypatch.setattr("app.services.server_exploration.time", lambda: clock[0])
    assert client.put(LIMITS, json=UNLIMITED | {"exploration_run_minutes": minutes}).status_code == 200
    headers = device(session)
    bounds = {"boxes": [{"lower": {"x": 0, "y": 63, "z": 0},
                         "upper": {"x": 3, "y": 63, "z": 0}}]}
    job = add_job(client, bounds, survey_mode="exact")
    assert assign(client, 81, job["id"]).status_code == 200
    call(client, headers, payload(region_protocol=1))
    survey = call(client, headers, payload("import", 1, final=True, region_protocol=1))
    assert survey["command"]["scan_targets"] == [{"x": 1, "y": 63, "z": 0}]

    def acknowledge(sequence, x, observations):
        return call(client, headers, payload(
            "step", sequence, region_protocol=1, pose=POSE | {"x": x},
            result={"command_id": sequence - 1, "success": True, "observations": observations},
        ))

    forward = acknowledge(2, 0, [{"x": 1, "y": 63, "z": 0, "name": "minecraft:air"}])
    assert forward["command"]["target"]["x"] == 1
    clock[0] += 61
    result = acknowledge(3, 1, [{"x": 2, "y": 63, "z": 0, "name": "minecraft:air"}])
    if minutes:
        assert result["status"] == "returning" and "time limit reached" in result["reason"]
        assert result["command"]["target"] == {"x": 0, "y": 63, "z": 0}
        assert result["command"]["scan_targets"] == []
        assert acknowledge(4, 0, [])["status"] == "completed"
        assert client.get(JOBS).json()[0]["completed"] is False
        resumed = call(client, headers, payload(run="next-run", region_protocol=1))
        assert resumed["status"] == "running" and resumed["command"]
    else:
        assert result["status"] == "running" and result["command"]["target"]["x"] == 2


def test_returning_for_fuel_does_not_complete_the_saved_job(client, session):
    headers = device(session)
    job_id = add_job(client, region(), survey_mode="exact")["id"]
    assert assign(client, 81, job_id).status_code == 200
    call(client, headers, payload(region_protocol=1, fuel=0))
    stopped = call(client, headers, payload("import", 1, final=True, region_protocol=1, fuel=0))
    assert stopped["status"] == "completed" and "Low fuel" in stopped["reason"]
    assert client.get(JOBS).json()[0]["completed"] is False


def test_world_scoped_draft_and_fill_do_not_require_a_turtle(client, session):
    draft = add_job(client)
    path = f"{JOBS}/{draft['id']}"
    assert draft["computer_ids"] == []
    assert draft["region"] is None
    assert draft["survey_mode"] == "terrain"
    assert draft["completed"] is False
    session.add(World(id=2, org_id=1, name="Elsewhere"))
    for x, y, z in ((9, 63, 0), (11, 63, 0), (10, 62, 0), (10, 64, 0),
                    (10, 63, -1), (10, 63, 1)):
        session.add(Block(org_id=1, owner_id=1, world_id=1, x=x, y=y, z=z, name="minecraft:stone"))
    session.commit()
    for query in ("?world_id=2", "?dimension=minecraft:the_nether"):
        assert client.get(JOBS + query).json() == []
        assert client.patch(path + query, json={"name": "Other"}).status_code == 404
    filled = client.post(path + "/fill", json=gap_data())
    assert filled.json() == {"region": region(10, 10)}
    assert client.get(JOBS).json() == [draft]
    amended = client.patch(path, json={"name": "Cave entrance", "survey_mode": "exact", **filled.json()}).json()
    assert amended["name"] == "Cave entrance" and amended["region"] == region(10, 10)
    assert amended["survey_mode"] == "exact"


def test_shared_assignment_starts_one_bounded_runner_and_hands_off_coverage(client, session):
    first_headers = device(session)
    second_pose = {**POSE, "x": 2, "z": 1}
    session.add(Computer(id=82, org_id=1, owner_id=1, world_id=1, type="turtle", **second_pose))
    session.add(DeviceCredential(computer_id=82, token_hash=digest("second-turtle")))
    session.commit()
    second_headers = {"Authorization": "Bearer second-turtle"}
    job_id = add_job(client, survey_mode="exact")["id"]
    path = f"{JOBS}/{job_id}"
    for ids in ([81, 82], [82, 81]):
        assert client.put(path + "/assignments", json={"computer_ids": ids}).status_code == 204
    assert client.get(JOBS).json()[0]["computer_ids"] == [81, 82]
    assert session.get(ExplorationJob, 81) is None
    browser_start = {"program": "explorer", "action": "start", "pathfinding_job_id": job_id}
    stale = client.post("/api/v1/computers/81/program", json=browser_start | {"pathfinding_job_id": job_id + 1})
    assert stale.json()["error"]["message"] == "Turtle is no longer assigned to this Pathfinding job"
    blocked = client.post("/api/v1/computers/81/program", json=browser_start)
    assert blocked.json()["error"]["message"] == "Apply a region to the assigned Pathfinding job before starting"
    assert client.post(DEVICE, headers=first_headers, json=payload(region_protocol=1)).status_code == 409
    assert client.patch(path, json={"region": region()}).status_code == 200
    assert client.post(DEVICE, headers=first_headers, json=payload()).status_code == 409
    call(client, first_headers, payload(region_protocol=1))
    survey = call(client, first_headers, payload("import", 1, final=True, region_protocol=1))
    assert survey["command"]["scan_targets"] == [{"x": 1, "y": 63, "z": 0}]
    row = client.get(JOBS).json()[0]
    assert row["active"] and row["active_computer_id"] == 81
    assert row["paused_computer_ids"] == []
    assert client.patch(path, json={"region": None}).status_code == 409
    assert client.patch(path, json={"survey_mode": "terrain"}).status_code == 409
    assert client.delete(path).status_code == 409
    assert assign(client, 81, None).status_code == 409
    second_start = payload(run="second-run", region_protocol=1, pose=second_pose)
    blocked = client.post(DEVICE, headers=second_headers, json=second_start)
    assert blocked.status_code == 409
    assert blocked.json()["error"]["message"] == "Another turtle is running this Pathfinding job"
    assert (
        client.post("/api/v1/computers/82/program", json=browser_start).json()["error"]["message"]
        == "Another turtle is running this Pathfinding job"
    )
    assert session.get(ExplorationJob, 82) is None

    paused = call(client, first_headers, payload(
        "pause", 2, region_protocol=1, result={
            "command_id": 1, "success": True,
            "observations": [{"x": 1, "y": 63, "z": 0, "name": "minecraft:stone"}],
        },
    ))
    assert paused["command"] is None
    row = client.get(JOBS).json()[0]
    assert row["active_computer_id"] is None and not row["completed"]
    assert row["paused_computer_ids"] == [81]
    assert assign(client, 81, None).status_code == 200
    assert client.get(JOBS).json()[0]["paused_computer_ids"] == []
    assert client.get("/api/v1/exploration/81").json()["status"] == "paused"
    call(client, second_headers, second_start)
    imported = call(client, second_headers, second_start | {"op": "import", "sequence": 1, "final": True})
    assert imported["command"]["scan_targets"] == [{"x": 2, "y": 63, "z": 0}]
    assert client.get(JOBS).json()[0]["active_computer_id"] == 82


def test_batch_assignment_rolls_back_when_a_selected_turtle_cannot_move(client, session):
    device(session)
    session.add(Computer(id=82, org_id=1, owner_id=1, world_id=1, type="turtle", **(POSE | {"x": 2})))
    session.add(ExplorationJob(
        computer_id=82, org_id=1, owner_id=1, world_id=1, dimension="minecraft:overworld",
        home_x=2, home_y=63, home_z=0, status="running",
    ))
    session.commit()
    previous = add_job(client)
    destination = add_job(client)
    assert assign(client, 81, previous["id"]).status_code == 200
    path = f"{JOBS}/{destination['id']}/assignments"

    busy = client.put(path, json={"computer_ids": [81, 82]})
    assert busy.status_code == 409
    assert "Turtle #82" in busy.json()["error"]["message"]
    assert client.put(path, json={"computer_ids": [81, 999]}).status_code == 404
    assert client.put(path, json={"computer_ids": [81, 81]}).status_code == 422
    assert [row["computer_ids"] for row in client.get(JOBS).json()] == [[81], []]


def test_default_terrain_job_follows_ground_and_returns_without_scanning_the_sky(client, session):
    headers = device(session)
    bounds = {
        "boxes": [
            {"lower": {"x": 0, "y": 62, "z": 0}, "upper": {"x": 1, "y": 319, "z": 0}}
        ]
    }
    job = add_job(client, bounds)
    assert job["survey_mode"] == "terrain"
    assert assign(client, 81, job["id"]).status_code == 200
    call(client, headers, payload(region_protocol=1))
    survey = call(client, headers, payload("import", 1, final=True, region_protocol=1))
    assert survey["command"]["scan_targets"] == [{"x": 0, "y": 62, "z": 0}]

    def acknowledge(sequence, x, observations):
        return call(client, headers, payload(
            "step", sequence, region_protocol=1, pose=POSE | {"x": x},
            result={"command_id": sequence - 1, "success": True, "observations": observations},
        ))

    along = acknowledge(2, 0, [{"x": 0, "y": 62, "z": 0, "name": "minecraft:stone"}])
    assert along["command"]["scan_targets"] == [{"x": 1, "y": 63, "z": 0}]
    forward = acknowledge(3, 0, [{"x": 1, "y": 63, "z": 0, "name": "minecraft:air"}])
    assert forward["command"]["target"] == {"x": 1, "y": 63, "z": 0}
    assert forward["command"]["scan_targets"] == [{"x": 1, "y": 62, "z": 0}]
    returning = acknowledge(4, 1, [{"x": 1, "y": 62, "z": 0, "name": "minecraft:stone"}])
    assert returning["status"] == "returning"
    assert returning["command"]["target"] == {"x": 0, "y": 63, "z": 0}
    assert returning["command"]["scan_targets"] == []
    assert client.get(JOBS).json()[0]["completed"] is False
    done = acknowledge(5, 0, [])
    assert done["status"] == "completed" and done["command"] is None
    row = client.get(JOBS).json()[0]
    assert row["completed"] and not row["active"]

    path = f"{JOBS}/{job['id']}"
    renamed = client.patch(path, json={"name": "Walkable ground", "region": bounds})
    assert renamed.status_code == 200 and renamed.json()["completed"]
    assert assign(client, 81, None).status_code == 200
    assert client.get(JOBS).json()[0]["completed"] is True

    assert assign(client, 81, job["id"]).status_code == 200
    restarted = call(client, headers, payload(run="resurvey", region_protocol=1))
    assert restarted["status"] == "running"
    assert client.get(JOBS).json()[0]["completed"] is False


@pytest.mark.parametrize("change_style", [False, True])
def test_resumed_return_only_completes_the_survey_that_was_finished(client, session, change_style):
    headers = device(session)
    job_id = add_job(client, region(), survey_mode="exact", use_geo_scanner=False)["id"]
    assert assign(client, 81, job_id).status_code == 200
    call(client, headers, payload(region_protocol=1))
    call(client, headers, payload("import", 1, final=True, region_protocol=1))
    step(client, headers, 2, observations=[{"x": 1, "y": 63, "z": 0, "name": "minecraft:air"}])
    away = POSE | {"x": 1}
    returning = step(client, headers, 3, away, observations=[
        {"x": 2, "y": 63, "z": 0, "name": "minecraft:stone"}
    ])
    assert returning["status"] == "returning"
    paused = call(client, headers, payload("pause", 4, pose=away, region_protocol=1))
    assert paused["status"] == "paused"
    if change_style:
        assert client.patch(f"{JOBS}/{job_id}", json={"survey_mode": "terrain"}).status_code == 200

    resumed = call(client, headers, payload(run="finish-return", pose=away, region_protocol=1))
    assert resumed["status"] == "returning"
    stopped = call(client, headers, payload(
        "step", 1, run="finish-return", region_protocol=1,
        result={"command_id": resumed["command"]["id"], "success": True},
    ))
    assert stopped["status"] == "completed"
    assert client.get(JOBS).json()[0]["completed"] is not change_style


@pytest.mark.parametrize("complete", [True, False])
def test_scoped_geo_sweep_and_upload_keep_the_original_region(client, session, complete):
    headers = device(session)
    bounds = {
        "boxes": [
            {"lower": {"x": 0, "y": 63, "z": 0}, "upper": {"x": 2, "y": 63, "z": 0}}
        ],
        "mesh": {"runs": [{"y": 63, "z": 1, "min_x": 1, "max_x": 1}]},
    }
    job = add_job(client, bounds, survey_mode="exact")
    path = f"{JOBS}/{job['id']}"
    assert job["use_geo_scanner"] is True
    assert assign(client, 81, job["id"]).status_code == 200
    call(client, headers, payload(region_protocol=1))
    command = call(client, headers, payload("import", 1, final=True, region_protocol=1))["command"]
    assert command["scoped_geo"] is True
    assert command["scan_targets"] == [{"x": 1, "y": 63, "z": 0}]
    assert client.patch(path, json={"use_geo_scanner": False}).status_code == 409

    # A radius-two sweep around home sees two selected blocks and one outside the mask.
    radius, side = 2, 5
    occupied = bytearray((side**3 + 7) // 8)
    for x, z in ((2, 0), (1, 1), (-1, 0)):
        index = ((x + radius) * side + radius) * side + z + radius
        occupied[index // 8] |= 1 << (index % 8)
    sweep = {"radius": radius}
    if complete:
        sweep["occupied"] = occupied.hex()
    report = payload(
        "step",
        2,
        region_protocol=1,
        result={"command_id": command["id"], "success": True, "geo": sweep},
    )
    reply = call(client, headers, report)
    assert call(client, headers, report) == reply
    scan = session.get(ExplorationScan, (81, command["id"]))
    assert scan.coverage.hex() == reply["geo_coverage"]
    assert scan.includes((2, 63, 0)) and scan.includes((1, 63, 1))
    assert not scan.includes((-1, 63, 0)) and not scan.includes((0, 63, 1))
    assert not scan.covers((0, 63, 1)), "Out-of-region air must remain unknown"
    if complete:
        assert scan.covers((1, 63, 0)) and not scan.blocks((1, 63, 0))
        assert not scan.blocks((-1, 63, 0)), "Discard outside occupancy before persisting"
        assert reply["status"] == "completed"
        assert client.get(JOBS).json()[0]["completed"] is True
    else:
        assert not scan.covers((1, 63, 0)), "Incomplete sweeps must not imply air"
        assert reply["command"]["scan_targets"] == command["scan_targets"]
        call(client, headers, payload("pause", 3, region_protocol=1))

    # A late upload still uses the old sweep mask even after editing the job.
    updated_bounds = {"boxes": [
        {"lower": {"x": -1, "y": 63, "z": 0}, "upper": {"x": 2, "y": 63, "z": 1}}
    ]}
    updated = client.patch(path, json={"region": updated_bounds, "use_geo_scanner": False})
    assert updated.status_code == 200 and updated.json()["use_geo_scanner"] is False
    assert updated.json()["completed"] is False
    if complete:
        assert call(client, headers, report) == reply
        assert client.get(JOBS).json()[0]["completed"] is False
    upload = {
        "run": "run-1",
        "center": {"x": 0, "y": 63, "z": 0},
        "radius": radius,
        "observations": [
            {"x": -1, "y": 63, "z": 0, "name": "minecraft:stone"},
            {"x": 1, "y": 63, "z": 1, "name": "minecraft:dirt"},
            {"x": 2, "y": 63, "z": 0, "name": "minecraft:stone"},
        ],
    }
    assert client.post(DEVICE + "/scan", headers=headers, json=upload).status_code == 409
    uploaded = client.post(
        DEVICE + "/scan", headers=headers, json=upload | {"command_id": command["id"]}
    )
    assert uploaded.json() == {"accepted": 3}
    assert session.exec(select(Block.x, Block.z).order_by(Block.x)).all() == [(1, 1), (2, 0)]

    resuming = call(client, headers, payload(run="scanner-off", region_protocol=1))
    assert "scoped_geo" not in resuming["command"]
    report = payload(
        "step",
        1,
        run="scanner-off",
        region_protocol=1,
        result={"command_id": 0, "success": True, "geo": sweep},
    )
    assert client.post(DEVICE, headers=headers, json=report).status_code == 422


def test_terrain_sweeps_route_to_surface_frontiers_without_surveying_sky(client, session):
    headers = device(session)
    job = add_job(client, {"boxes": [
        {"lower": {"x": 0, "y": 62, "z": 0}, "upper": {"x": 4, "y": 70, "z": 0}}
    ]})
    assert assign(client, 81, job["id"]).status_code == 200
    call(client, headers, payload(region_protocol=1))
    survey = call(client, headers, payload("import", 1, final=True, region_protocol=1))
    assert survey["command"]["scoped_geo"]
    radius, side = 2, 5
    occupied = bytearray((side**3 + 7) // 8)
    for x in range(3):
        index = ((x + radius) * side + radius - 1) * side + radius
        occupied[index // 8] |= 1 << (index % 8)
    command = call(client, headers, payload(
        "step", 2, region_protocol=1, result={
            "command_id": 1, "success": True,
            "geo": {"radius": radius, "occupied": occupied.hex()},
            "observations": [{"x": 0, "y": 62, "z": 0, "name": "minecraft:stone"}],
        },
    ))["command"]
    assert command["target"] == {"x": 1, "y": 63, "z": 0}
    assert command["scan_targets"] == []
    edge = call(client, headers, payload(
        "step", 3, region_protocol=1, pose=POSE | {"x": 1},
        result={"command_id": 2, "success": True},
    ))["command"]
    assert edge["target"] == {"x": 2, "y": 63, "z": 0}
    assert edge["scan_targets"] == [{"x": 3, "y": 63, "z": 0}]


def test_assignment_requires_turtle_control_and_shared_job_visibility(client, session):
    device(session)
    user = session.get(User, 1)
    user.role = "member"
    session.add(User(id=2, org_id=1, username="other", password_hash=user.password_hash))
    session.commit()
    draft = add_job(client, region())
    job = session.get(PathfindingJob, draft["id"])
    job.owner_id = 2
    session.commit()
    assert client.get(JOBS).json() == []
    assert assign(client, 81, job.id).status_code == 404
    org = session.get(Organisation, 1)
    org.share_turtles = True
    session.commit()
    assert not client.get(JOBS).json()[0]["can_edit"]
    assert assign(client, 81, job.id).status_code == 403
    assert client.patch(f"{JOBS}/{job.id}", json={"region": None}).status_code == 403
    assert client.delete(f"{JOBS}/{job.id}").status_code == 403
    org.share_control = True
    session.commit()
    assert assign(client, 81, job.id).status_code == 200


def test_deleting_a_turtle_preserves_the_shared_geometry(client, session):
    device(session)
    job_id = add_job(client, region())["id"]
    assert assign(client, 81, job_id).status_code == 200
    assert client.delete("/api/v1/computers/81").status_code == 204
    row = client.get(JOBS).json()[0]
    assert row["region"] == region() and row["computer_ids"] == []
    assert client.delete(f"{JOBS}/{job_id}").status_code == 204
    assert client.get(JOBS).json() == []


def test_controller_idle_ack_releases_a_stale_shared_run(client, session, monkeypatch):
    headers = device(session)
    job_id = add_job(client, region(), survey_mode="exact")["id"]
    assert assign(client, 81, job_id).status_code == 200
    call(client, headers, payload(region_protocol=1))
    imported = payload("import", 1, final=True, region_protocol=1)
    assert call(client, headers, imported)["command"] is not None

    async def acknowledge_idle(computer_id, action):
        assert (computer_id, action) == (81, "pause")
        return dict(
            request_id="0" * 32, computer_id=81,
            action="pause", program="explorer", status="idle",
        )

    monkeypatch.setattr(
        "app.api.v1.endpoints.computers.computer_manager.request_program", acknowledge_idle
    )
    assert client.post(
        "/api/v1/computers/81/program", json={"program": "explorer", "action": "pause"}
    ).status_code == 200
    assert not client.get(JOBS).json()[0]["active"]
    stopped = call(client, headers, imported)
    assert stopped["status"] == "paused" and stopped["command"] is None
    assert client.delete(f"{JOBS}/{job_id}").status_code == 204
    assert client.get(JOBS).json() == []
    session.expire_all()
    assert session.get(PathfindingAssignment, 81) is None
    assert session.get(ExplorationJob, 81).pathfinding_job_id is None
    assert session.get(Computer, 81) is not None


def test_migration_preserves_legacy_region_and_active_run(client, session):
    existing_job = add_job(client, region(10, 10))
    headers = device(session)
    stored = MiningRunRegion.model_validate(region())
    scope = dict(org_id=1, owner_id=1, world_id=1, dimension="minecraft:overworld")
    session.add(ExplorationRegion(computer_id=81, region_json=stored.model_dump_json(), **scope))
    session.commit()
    call(client, headers, payload(region_protocol=1))
    pending = call(client, headers, payload("import", 1, final=True, region_protocol=1))

    # Model a database from before the run link and Explorer rename columns.
    engine = session.get_bind()
    with engine.begin() as connection:
        old_label = connection.exec_driver_sql(
            "SELECT label FROM computer WHERE id = 81"
        ).scalar_one()
        connection.exec_driver_sql("ALTER TABLE computer DROP COLUMN label_locked")
        connection.exec_driver_sql("ALTER TABLE minejob DROP COLUMN name")
        connection.exec_driver_sql("ALTER TABLE buildjob DROP COLUMN name")
        connection.exec_driver_sql("ALTER TABLE pathfindingjob DROP COLUMN survey_mode")
        connection.exec_driver_sql("ALTER TABLE pathfindingjob DROP COLUMN use_geo_scanner")
        connection.exec_driver_sql("ALTER TABLE pathfindingjob DROP COLUMN completed")
        connection.exec_driver_sql("ALTER TABLE explorationscan DROP COLUMN coverage")
        connection.exec_driver_sql("ALTER TABLE serverpolicy DROP COLUMN exploration_run_minutes")
        connection.exec_driver_sql("ALTER TABLE serverpolicy DROP COLUMN exploration_cube_cells")
        ddl = connection.exec_driver_sql(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'explorationjob'"
        ).scalar_one()
        missing_columns = ("pathfinding_job_id", "started_at", "survey_exhausted")
        old_ddl = "\n".join(line for line in ddl.splitlines()
                            if not any(column in line for column in missing_columns))
        old_ddl = old_ddl.replace("CREATE TABLE explorationjob", "CREATE TABLE old_job")
        old_ddl = old_ddl.replace("REFERENCES computer (id),", "REFERENCES computer (id)")
        connection.exec_driver_sql(old_ddl)
        columns = ", ".join(
            column.name for column in ExplorationJob.__table__.columns
            if column.name not in missing_columns
        )
        connection.exec_driver_sql(f"INSERT INTO old_job ({columns}) SELECT {columns} FROM explorationjob")
        connection.exec_driver_sql("DROP TABLE explorationjob")
        connection.exec_driver_sql("ALTER TABLE old_job RENAME TO explorationjob")

    initialize_schema(engine)
    initialize_schema(engine)
    assert client.get(LIMITS).json() == UNLIMITED
    with engine.connect() as connection:
        assert connection.exec_driver_sql(
            "SELECT label, label_locked FROM computer WHERE id = 81"
        ).one() == (old_label, False)
    jobs = client.get(JOBS).json()
    existing, row = jobs
    assert existing["id"] == existing_job["id"] and existing["survey_mode"] == "exact"
    assert existing["use_geo_scanner"] is True
    assert existing["completed"] is False
    assert existing["region"] == existing_job["region"]
    assert row["region"] == region() and row["computer_ids"] == [81]
    assert row["survey_mode"] == "exact"
    assert row["active_computer_id"] == 81
    assert call(client, headers, payload("import", 1, final=True, region_protocol=1)) == pending
    session.expire_all()
    assert session.get(ExplorationRegion, 81) is None
    assert session.get(ExplorationVisit, (81, 0, 63, 0)) is not None
