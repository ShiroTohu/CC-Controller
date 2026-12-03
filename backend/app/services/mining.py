"""Build Mine records from trusted scope and evaluate confirmed target policies."""

from collections.abc import Iterable, Iterator, Set
from itertools import batched

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, tuple_
from sqlmodel import Session, select

from app.models.blocks import Block
from app.models.computers import Computer
from app.models.mining import MineJob
from app.schemas.mining import Cell, MineBlock, MinePlan, MinePoint, MineSelection
from app.schemas.mining_region import MiningRun
from app.services.access import Scope, can_manage_device
from app.services.terrain import AIR

NEVER_DIG = frozenset(
    AIR
    | {
        "minecraft:water",
        "minecraft:lava",
        "minecraft:bubble_column",
        "minecraft:bedrock",
    }
)


def require_mining_device(session: Session, scope: Scope, computer_id: int) -> Computer:
    """Mining permission is independent of shared movement control."""
    device = session.get(Computer, computer_id)
    if (
        device is None
        or device.type != "turtle"
        or device.owner_id is None
        or device.world_id != scope.world_id
        or device.dimension != scope.dimension
    ):
        raise HTTPException(404, "Turtle not found")
    can_manage_device(scope.user, device)
    return device


def _permitted(block_type: str, permitted_types: Set[str]) -> bool:
    return block_type not in NEVER_DIG and block_type in permitted_types


def run_predicates(runs: Iterable[MiningRun]) -> Iterator:
    """Bound SQL expression depth and bind parameters for sparse geometry."""
    for batch in batched(runs, 96):
        yield or_(
            *(
                and_(
                    Block.y == run.y,
                    Block.z == run.z,
                    Block.x.between(run.min_x, run.max_x),
                )
                for run in batch
            )
        )


def latest_mining_observations(scope: Scope, predicate, after: MinePoint | None = None):
    axes = Block.x, Block.y, Block.z
    latest_ids = scope.query(Block, kind="map").with_only_columns(func.max(Block.id))
    if after is not None:
        latest_ids = latest_ids.where(tuple_(*axes) > tuple_(*after.cell()))
    latest_ids = latest_ids.where(predicate).group_by(*axes)
    # Select the latest visible row before checking its type. An older matching
    # row must not override air or another superseding observation.
    return select(*axes, Block.name).where(Block.id.in_(latest_ids))


def _map_observations(
    session: Session, scope: Scope, selection: MineSelection
) -> dict[Cell, str]:
    matches = []
    if selection.painted_types:
        matches.append(
            tuple_(Block.x, Block.y, Block.z).in_(list(selection.painted_types))
        )
    if not selection.include_unmapped:
        for cube in selection.cuboids:
            matches.append(
                and_(
                    Block.x.between(cube.lower.x, cube.upper.x),
                    Block.y.between(cube.lower.y, cube.upper.y),
                    Block.z.between(cube.lower.z, cube.upper.z),
                )
            )
    observed = {}
    if matches:
        observed.update(
            ((x, y, z), name)
            for x, y, z, name in session.exec(
                latest_mining_observations(scope, or_(*matches))
            )
        )
    if not selection.include_unmapped:
        for predicate in run_predicates(
            run for shape in selection.run_shapes for run in shape.runs
        ):
            observed.update(
                ((x, y, z), name)
                for x, y, z, name in session.exec(
                    latest_mining_observations(scope, predicate)
                )
            )
    return observed


def prepare_mine_job(
    session: Session,
    scope: Scope,
    computer_id: int,
    selection: MineSelection,
    home: MinePoint,
    *,
    permitted_types: Set[str],
) -> MineJob:
    """Prepare an unsaved job using a server-supplied positive block policy."""
    device = require_mining_device(session, scope, computer_id)
    explicit_types = set(selection.painted_types.values())
    for shape in selection.shapes:
        explicit_types.update(shape.block_types or ())
    for block_type in sorted(explicit_types):
        if not _permitted(block_type, permitted_types):
            raise HTTPException(
                422, f"Unsupported or protected Mine block: {block_type}"
            )

    mapped = _map_observations(session, scope, selection)
    for cell, expected_type in selection.painted_types.items():
        if cell not in selection.kept_cells and mapped.get(cell) != expected_type:
            raise HTTPException(
                409, f"Painted block at {cell} no longer matches the map"
            )

    admitted = ()
    if not selection.include_unmapped:
        admitted = tuple(
            MineBlock(x=x, y=y, z=z, block_type=block_type)
            for (x, y, z), block_type in sorted(mapped.items())
            if (x, y, z) not in selection.kept_cells
            and _permitted(block_type, permitted_types)
            and selection.matches_shape_policy((x, y, z), block_type)
        )
    if (
        not admitted
        and not selection.include_unmapped
        and not (selection.painted_types.keys() - selection.kept_cells)
    ):
        raise HTTPException(422, "Mine has no admitted target cells")

    plan = MinePlan(selection=selection, admitted=admitted)
    return MineJob(
        computer_id=computer_id,
        owner_id=device.owner_id,
        confirmed_by_id=scope.user.id,
        org_id=scope.user.org_id,
        world_id=scope.world_id,
        dimension=scope.dimension,
        home_x=home.x,
        home_y=home.y,
        home_z=home.z,
        plan_json=plan.model_dump_json(),
    )


def matches_mine_target(
    plan: MinePlan, cell: Cell, live_type: str, *, permitted_types: Set[str]
) -> bool:
    """Check target scope against a live type; pose and live safety are separate."""
    if cell not in plan.target_cells or not _permitted(live_type, permitted_types):
        return False
    selection = plan.selection
    if selection.painted_types.get(cell) == live_type:
        return True
    admitted_type = plan.admitted_types.get(cell)
    return (
        selection.include_unmapped or admitted_type is not None
    ) and selection.matches_shape_policy(cell, live_type, admitted_type)
