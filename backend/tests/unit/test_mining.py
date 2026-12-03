import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import event, inspect
from sqlmodel import Session, create_engine

from app.core.database import initialize_schema
from app.models.auth import Organisation, User, World
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.mining import MineAction, MineActionStatus, MineJob, MineJobStatus
from app.schemas.mining import (
    MineBlock,
    MineCuboid,
    MinePlan,
    MinePoint,
    MineProgress,
    MineRunShape,
    MineSelection,
)
from app.schemas.mining_region import MAX_MINING_RUNS, MiningRun
from app.services.access import get_scope
from app.services.mining import matches_mine_target, prepare_mine_job

STONE = "minecraft:stone"
ORE = "minecraft:iron_ore"
AIR = "minecraft:air"
PERMITTED = frozenset({STONE, ORE})
HOME = MinePoint(x=-3, y=-64, z=-1)


def point(x):
    return MinePoint(x=x, y=-64, z=-1)


def block(x, block_type):
    return MineBlock(**point(x).model_dump(), block_type=block_type)


def cuboid(min_x, max_x, *types):
    return MineCuboid(lower=point(min_x), upper=point(max_x), block_types=types or None)


@pytest.fixture
def devices(session):
    org = Organisation(id=1, name="Mine", share_turtles=True, share_control=True)
    owner = User(id=1, org_id=1, username="miner", role="member")
    member = User(
        id=2, org_id=1, username="member", role="member", is_server_admin=True
    )
    admin = User(id=3, org_id=1, username="admin", role="admin")
    device = Computer(
        id=1, type="turtle", owner_id=1, org_id=1, world_id=1, **HOME.model_dump()
    )
    session.add_all(
        [
            org,
            owner,
            member,
            admin,
            World(id=1, org_id=1, name="Mine"),
            World(id=2, org_id=1, name="Different world"),
            device,
        ]
    )
    session.commit()
    return org, owner, member, admin, device


def save_observation(session, x, block_type, *, owner_id=1, **overrides):
    attributes = dict(org_id=1, world_id=1, owner_id=owner_id, **point(x).model_dump())
    session.add(Block(name=block_type, **(attributes | overrides)))
    session.commit()


def prepare(session, user, selection, **options):
    scope = get_scope(session, user, **options)
    return prepare_mine_job(
        session, scope, 1, selection, HOME, permitted_types=PERMITTED
    )


def matches(plan, x, block_type, permitted_types=PERMITTED):
    return matches_mine_target(
        plan, point(x).cell(), block_type, permitted_types=permitted_types
    )


def test_volume_guards_huge_boxes_and_bounds_the_union():
    with pytest.raises(ValidationError, match="Cuboid exceeds 16384 cells"):
        MineCuboid(
            lower=MinePoint(x=-30_000_000, y=-64, z=-30_000_000),
            upper=MinePoint(x=30_000_000, y=319, z=30_000_000),
        )

    # Inclusive upper bounds and large overlaps count only once.
    selection = MineSelection(cuboids=(cuboid(-8192, 8191), cuboid(-100, 100)))
    assert len(selection.shape_cells) == 16_384
    assert point(-8192).cell() in selection.shape_cells
    assert point(8191).cell() in selection.shape_cells

    with pytest.raises(ValidationError, match="Shape union exceeds 16384 cells"):
        MineSelection(
            cuboids=(cuboid(-8192, 0), cuboid(1, 8192), cuboid(20_000, 20_001))
        )

    with pytest.raises(ValidationError, match="Shape union exceeds 16384 cells"):
        MineSelection(
            cuboids=(cuboid(-8192, 0),),
            run_shapes=(run_shape(1, 8192),),
        )
    with pytest.raises(ValidationError, match="16384 runs"):
        MineSelection.model_validate(
            {
                "run_shapes": [
                    {"runs": [{}] * (MAX_MINING_RUNS // 2 + 1)},
                    {"runs": [{}] * (MAX_MINING_RUNS // 2)},
                ],
            }
        )
    with pytest.raises(ValidationError, match="32 shapes"):
        MineSelection(cuboids=(cuboid(0, 0),) * 32, run_shapes=(run_shape(0, 0),))


def run_shape(lower, upper, *types):
    return MineRunShape(
        runs=(MiningRun(y=-64, z=-1, min_x=lower, max_x=upper),),
        block_types=types or None,
    )


@pytest.mark.parametrize(
    "payload",
    [
        {"cuboids": [{"lower": {"x": 0, "y": 320, "z": 0}, "upper": point(0)}]},
        {"painted": [{"x": True, "y": 0, "z": 0, "block_type": STONE}]},
        {"painted": [{"x": 0, "y": 0, "z": -30_000_001, "block_type": STONE}]},
        {"painted": [{"x": "0", "y": 0, "z": 0, "block_type": STONE}]},
        {"painted": [block(0, STONE)] * 257},
        {"painted": [block(0, STONE), block(0, ORE)]},
        {"painted": [block(0, STONE)], "keep": [point(0)]},
        {"cuboids": [{"lower": point(0), "upper": point(0), "block_types": []}]},
        {"cuboids": [{"lower": point(0), "upper": point(-1)}]},
        {"cuboids": [cuboid(0, 0)], "include_unmapped": "false"},
        {"cuboids": [cuboid(0, 0)], "allow_access_tunnels": True},
    ],
)
def test_rejects_invalid_geometry_or_draft_controls(payload):
    with pytest.raises(ValidationError):
        MineSelection.model_validate(payload)


@pytest.mark.parametrize(
    "name", ["stone", "minecraft:*", "Minecraft:stone", STONE + " "]
)
def test_requires_exact_block_ids(name):
    with pytest.raises(ValidationError):
        block(0, name)


def test_conditional_targets_dedupe_respect_each_filter_and_keep(session, devices):
    _, owner, _, _, _ = devices
    save_observation(session, 1, STONE)
    save_observation(session, 4, ORE)
    selection = MineSelection(
        cuboids=(cuboid(-2, 0, STONE), cuboid(-1, 1, ORE), cuboid(8, 8)),
        painted=(block(1, STONE), block(4, ORE), block(4, ORE)),
        keep=(point(0),),
    )
    plan = MinePlan.model_validate_json(prepare(session, owner, selection).plan_json)
    assert plan.target_cells == {point(x).cell() for x in (-2, -1, 1, 4, 8)}
    assert matches(plan, -2, STONE)
    assert not matches(plan, -2, ORE)
    assert matches(plan, -1, STONE) and matches(plan, -1, ORE)
    assert not matches(plan, 0, STONE) and not matches(plan, 0, ORE)
    assert matches(plan, 1, STONE) and matches(plan, 1, ORE)
    assert matches(plan, 4, ORE) and not matches(plan, 4, STONE)
    assert not matches(plan, 5, STONE)
    assert matches(plan, 8, STONE)
    assert not matches(plan, 8, "example:unknown")
    assert not matches(plan, 8, "minecraft:water", {"minecraft:water"})
    assert not matches(plan, 8, AIR, {AIR})


def test_frozen_map_admission_uses_visible_scoped_observations(session, devices):
    org, owner, _, _, _ = devices
    save_observation(session, -2, STONE)
    save_observation(session, -1, STONE, world_id=2)
    save_observation(session, 0, ORE, dimension="minecraft:the_nether")
    save_observation(session, 1, STONE, org_id=2)
    save_observation(session, 2, ORE, owner_id=2)
    save_observation(session, 3, STONE)
    save_observation(session, 3, AIR, owner_id=2)
    selection = MineSelection(
        cuboids=(cuboid(-2, 3, STONE), cuboid(-2, 3, ORE)), include_unmapped=False
    )

    private = MinePlan.model_validate_json(prepare(session, owner, selection).plan_json)
    assert private.target_cells == {point(-2).cell(), point(3).cell()}

    org.share_map = True
    session.commit()
    shared = MinePlan.model_validate_json(prepare(session, owner, selection).plan_json)
    assert shared.target_cells == {point(-2).cell(), point(2).cell()}
    assert matches(shared, -2, STONE)
    # Admission by the stone box does not open the overlapping ore box.
    assert not matches(shared, -2, ORE)
    assert matches(shared, 2, ORE)
    save_observation(session, 0, ORE)
    assert not matches(shared, 0, ORE)
    assert matches(
        MinePlan.model_validate_json(prepare(session, owner, selection).plan_json),
        0,
        ORE,
    )


@pytest.mark.parametrize("include_unmapped", [False, True])
def test_mixed_shapes_keep_exact_holes_and_same_shape_policy(
    session, devices, include_unmapped
):
    org, owner, _, _, _ = devices
    org.share_map = True
    for x in (0, 1, 2, 3):
        save_observation(session, x, STONE)
    save_observation(session, 4, STONE, dimension="minecraft:the_nether")
    save_observation(session, 5, ORE)
    save_observation(session, 5, AIR, owner_id=2)
    stone_runs = MineRunShape(
        runs=(run_shape(0, 1).runs[0], run_shape(3, 5).runs[0]),
        block_types=(STONE,),
    )
    selection = MineSelection(
        cuboids=(cuboid(0, 1, ORE),),
        run_shapes=(stone_runs,),
        painted=(block(1, ORE),),
        keep=(point(1),),
        include_unmapped=include_unmapped,
    )
    plan = MinePlan.model_validate_json(prepare(session, owner, selection).plan_json)
    assert plan.target_cells == {
        point(x).cell() for x in ((0, 3, 4, 5) if include_unmapped else (0, 3))
    }
    assert matches(plan, 0, STONE)
    assert matches(plan, 0, ORE) == include_unmapped
    assert not matches(plan, 1, ORE) and not matches(plan, 1, STONE)
    assert not matches(plan, 2, STONE)
    assert matches(plan, 4, STONE) == include_unmapped
    assert not matches(plan, 5, ORE)


@pytest.mark.parametrize("include_unmapped", [False, True])
def test_mine_reads_paint_and_shapes_in_one_observation_statement(
    session, devices, include_unmapped
):
    _, owner, _, _, _ = devices
    for x in (0, 2, 3, 5):
        save_observation(session, x, STONE)
    scope = get_scope(session, owner)
    selection = MineSelection(
        cuboids=(cuboid(0, 0),),
        run_shapes=(
            MineRunShape(
                runs=tuple(
                    MiningRun(y=-64, z=z, min_x=2, max_x=2) for z in range(-1, 100)
                )
            ),
        ),
        painted=(block(5, STONE),),
        include_unmapped=include_unmapped,
    )
    connection = session.connection()
    reads = []

    def record_terrain_read(conn, cursor, statement, parameters, context, executemany):
        if "FROM block" in statement:
            reads.append(statement)

    event.listen(connection, "before_cursor_execute", record_terrain_read)
    try:
        job = prepare_mine_job(
            session, scope, 1, selection, HOME, permitted_types=PERMITTED
        )
    finally:
        event.remove(connection, "before_cursor_execute", record_terrain_read)
    assert len(reads) == 1

    plan = MinePlan.model_validate_json(job.plan_json)
    assert set(plan.admitted_types) == (
        set() if include_unmapped else {point(0).cell(), point(2).cell()}
    )
    assert point(5).cell() in plan.target_cells
    assert point(3).cell() not in plan.target_cells


def test_rejects_unsupported_ids_and_stale_paint(session, devices):
    _, owner, _, _, _ = devices
    with pytest.raises(HTTPException, match="422: Unsupported or protected"):
        prepare(
            session, owner, MineSelection(cuboids=(cuboid(0, 0, "example:unknown"),))
        )
    with pytest.raises(HTTPException, match="422: Unsupported or protected"):
        prepare(session, owner, MineSelection(painted=(block(0, "minecraft:water"),)))
    with pytest.raises(HTTPException, match="409: Painted block"):
        prepare(session, owner, MineSelection(painted=(block(0, ORE),)))
    save_observation(session, 0, STONE)
    with pytest.raises(HTTPException, match="409: Painted block"):
        prepare(session, owner, MineSelection(painted=(block(0, ORE),)))
    with pytest.raises(HTTPException, match="422: Mine has no admitted"):
        prepare(
            session,
            owner,
            MineSelection(cuboids=(cuboid(0, 0, ORE),), include_unmapped=False),
        )


def test_mining_requires_device_owner_or_org_admin_in_exact_scope(session, devices):
    _, owner, member, admin, device = devices
    selection = MineSelection(cuboids=(cuboid(0, 0),))
    with pytest.raises(HTTPException, match="403: Turtle owner"):
        prepare(session, member, selection)
    with pytest.raises(HTTPException, match="404: Turtle not found"):
        prepare(session, admin, selection, world_id=2)
    with pytest.raises(HTTPException, match="404: Turtle not found"):
        prepare(session, admin, selection, dimension="minecraft:the_nether")
    device.org_id = 2
    with pytest.raises(HTTPException, match="404: Turtle not found"):
        prepare(session, admin, selection)
    device.org_id = 1
    device.type = "computer"
    with pytest.raises(HTTPException, match="404: Turtle not found"):
        prepare(session, owner, selection)


def test_job_progress_and_uncertain_action_round_trip(session, devices):
    _, _, _, admin, _ = devices
    job = prepare(session, admin, MineSelection(cuboids=(cuboid(-2, -1),)))
    assert job.id is None
    assert (job.computer_id, job.owner_id, job.confirmed_by_id) == (1, 1, 3)
    assert (job.org_id, job.world_id, job.dimension) == (1, 1, "minecraft:overworld")
    assert (job.home_x, job.home_y, job.home_z) == HOME.cell()
    assert job.status == MineJobStatus.PAUSED
    job.status = MineJobStatus.CANCELLING
    job.progress_json = MineProgress.model_validate(
        {"resolved": [point(-2).model_dump() | {"outcome": "mined"}]}
    ).model_dump_json()
    session.add(job)
    session.flush()
    job_id = job.id
    session.add(
        MineAction(
            job_id=job_id,
            sequence=1,
            request_json="{}",
            status=MineActionStatus.UNCERTAIN,
        )
    )
    session.commit()
    session.expunge_all()
    recovered = session.get(MineJob, job_id)
    action = session.get(MineAction, (job_id, 1))
    assert recovered.status == MineJobStatus.CANCELLING
    progress = MineProgress.model_validate_json(recovered.progress_json)
    assert progress.resolved[0].cell() == (-2, -64, -1)
    assert (
        point(-1).cell()
        in MinePlan.model_validate_json(recovered.plan_json).target_cells
    )
    assert action.status == MineActionStatus.UNCERTAIN
    assert action.result_json is None


def test_existing_database_gains_mining_tables_without_rewriting_accounts(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'existing.db'}")
    Organisation.__table__.create(engine)
    with Session(engine) as session:
        session.add(Organisation(id=9, name="Existing account"))
        session.commit()
    for _ in range(2):
        initialize_schema(engine)
    assert {"minejob", "mineaction"}.issubset(inspect(engine).get_table_names())
    with Session(engine) as session:
        assert session.get(Organisation, 9).name == "Existing account"
    engine.dispose()
