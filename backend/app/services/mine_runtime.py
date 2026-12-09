"""Mine lifecycle and the durable, single-action turtle protocol."""

from functools import lru_cache
from json import dumps, loads
from time import time
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlmodel import Session, select

from app.core.config import get_settings
from app.core.database import get_engine
from app.core.security import policy
from app.models.auth import User
from app.models.computers import Computer
from app.models.exploration import ExplorationJob
from app.models.mining import MineAction, MineActionStatus, MineJob, MineJobStatus
from app.schemas.block import BlockCreate
from app.schemas.mining import (
    Cell,
    CreateMine,
    MineCellProgress,
    MineInstruction,
    MinePlan,
    MinePoint,
    MinePose,
    MineProgress,
    MineReceipt,
    MineResult,
    MineTick,
    ResolveMineAction,
)
from app.schemas.mining_access import (
    MAX_ACCESS_DIGS,
    AccessApproval,
    CreateMineWithAccess,
)
from app.schemas.mining_quarry import (
    CHUNK_SIZE,
    CreateQuarry,
    QuarryPlan,
    QuarryProgress,
)
from app.schemas.mining_prospecting import CreateProspecting
from app.schemas.mining_region import merge_intervals
from app.services.access import Scope, get_scope
from app.services.device_service import lock_terrain_writes
from app.services.mine_planner import (
    HEADINGS,
    MAX_SURVEY_CELLS,
    PERMITTED_TYPES,
    choose_target,
    facing,
    key,
    routes,
)
from app.services.mining import (
    matches_mine_target,
    prepare_mine_job,
    require_mining_device,
)
from app.services.mining_access import (
    HOST_TYPES,
    matches_approved_access,
    next_access_step,
    observed_near_home,
    preview_access,
)
from app.services.mining_prospecting import (
    choose_prospecting_step,
    matches_prospecting_target,
    prospecting_plan,
)
from app.services.mining_quarry import (
    MAX_APPROACH_INSPECTIONS,
    approach_entry,
    choose_quarry_target,
    estimate_entry,
    matches_quarry_target,
    reachable_top_face,
    trim_quarry_survey,
)
from app.services.observations import store_observations
from app.services.mining_deposit import deposit_step
from app.services.telemetry_service import serialize
from app.services.terrain import AIR

FINISHED = (MineJobStatus.CANCELLED, MineJobStatus.COMPLETED)
OPEN_ACTION = (MineActionStatus.PENDING, MineActionStatus.UNCERTAIN)
PICKAXE = "minecraft:diamond_pickaxe"
ACTION_SECONDS = 5
ACCESS_LIVE_SURVEY_LIMIT = 12


class MineRuntime(BaseModel):
    pose: MinePose
    loader_side: Literal["left", "right"]
    loader_item: str
    observations: dict[str, str] = Field(
        default_factory=dict, max_length=MAX_SURVEY_CELLS
    )
    returning: Literal["service", "complete", "resume"] | None = None
    run_id: str | None = None
    # Charged in the same transaction that journals an access dig, before any
    # native call. Lost results and later refills cannot grant another attempt.
    charged_access: list[Cell] = Field(default_factory=list, max_length=MAX_ACCESS_DIGS)
    return_obstructions: set[Cell] = Field(
        default_factory=set, max_length=MAX_SURVEY_CELLS
    )
    recheck_return: bool = False
    access_air_checks: int | None = Field(
        default=None, ge=0, le=ACCESS_LIVE_SURVEY_LIMIT
    )
    # Defaults preserve persisted jobs written before deposits existed.
    deposit_point: MinePoint | None = None
    deposit_done: bool = False


def lock_mining(session: Session, org_id: int):
    # Use the terrain lock in the same order as checked observation writes.
    # SQLite must acquire its write lock *before* reading reservation state.
    if session.get_bind().dialect.name == "sqlite":
        session.execute(text("BEGIN IMMEDIATE"))
    else:
        lock_terrain_writes(session, org_id)


def _open_jobs():
    return select(MineJob).where(MineJob.status.not_in(FINISHED))


@lru_cache(maxsize=16)
def _plan(kind: str, plan_json: str) -> MinePlan | QuarryPlan:
    model = QuarryPlan if kind == "quarry" else MinePlan
    return model.model_validate_json(plan_json)


def _overlaps(first: MinePlan | QuarryPlan, second: MinePlan | QuarryPlan) -> bool:
    if isinstance(first, MinePlan) and isinstance(second, MinePlan):
        return not first.target_cells.isdisjoint(second.target_cells)
    if isinstance(first, QuarryPlan) and isinstance(second, QuarryPlan):
        return first.overlaps(second)
    mine, quarry = (first, second) if isinstance(first, MinePlan) else (second, first)
    return any(quarry.contains(cell) for cell in mine.target_cells)


@lru_cache(maxsize=16)
def _access(access_json: str | None) -> AccessApproval | None:
    return AccessApproval.model_validate_json(access_json) if access_json else None


def _reserved_corridor(job: MineJob) -> frozenset[Cell]:
    approval = _access(job.access_json)
    return (
        frozenset(block.cell() for block in approval.corridor.cells)
        if approval
        else frozenset()
    )


def _corridor_intersects(cells: frozenset[Cell], plan: MinePlan | QuarryPlan) -> bool:
    if isinstance(plan, MinePlan):
        return not cells.isdisjoint(plan.target_cells)
    return any(plan.contains(cell) for cell in cells)


def _occupied(session, org_id, world_id, dimension, device_id):
    devices = set(
        session.exec(
            select(Computer.x, Computer.y, Computer.z).where(
                Computer.org_id == org_id,
                Computer.world_id == world_id,
                Computer.dimension == dimension,
                Computer.id != device_id,
            )
        )
    )
    homes = session.exec(
        select(MineJob.home_x, MineJob.home_y, MineJob.home_z).where(
            MineJob.org_id == org_id,
            MineJob.world_id == world_id,
            MineJob.dimension == dimension,
            MineJob.computer_id != device_id,
            MineJob.status.not_in(FINISHED),
        )
    )
    return devices | set(homes)


def _home(job) -> Cell:
    return job.home_x, job.home_y, job.home_z


def _possible_return(current, state, occupied):
    """Formerly verified cells can propose inspections, never blind moves."""
    seen = {
        **state.observations,
        **{key(cell): "minecraft:air" for cell in state.return_obstructions},
    }
    return routes(current, seen, occupied)


def unfinished_mine(session: Session, computer_id: int) -> MineJob | None:
    return session.exec(_open_jobs().where(MineJob.computer_id == computer_id)).first()


def _latest_action(session: Session, job: MineJob) -> MineAction | None:
    return session.exec(
        select(MineAction)
        .where(MineAction.job_id == job.id)
        .order_by(MineAction.sequence.desc())
        .limit(1)
    ).first()


def _pause(job, reason):
    if job.status != MineJobStatus.CANCELLING:
        job.status = MineJobStatus.PAUSED
    job.reason = reason


def _invalidate(session, job, reason):
    action = _latest_action(session, job)
    if action is not None and action.status in OPEN_ACTION:
        action.status = MineActionStatus.UNCERTAIN
        reason += "; outstanding action outcome is unknown"
    _pause(job, reason)


def recover_mines(engine):
    with Session(engine) as session:
        for job in session.exec(_open_jobs()):
            action = _latest_action(session, job)
            if job.status == MineJobStatus.RUNNING or (
                action and action.status in OPEN_ACTION
            ):
                _invalidate(session, job, "Server restarted; confirm Resume")
        session.commit()


def reset_mine_connection(computer_id, org_id):
    if org_id is None:
        return
    with Session(get_engine()) as session:
        lock_mining(session, org_id)
        job = unfinished_mine(session, computer_id)
        if job is not None:
            action = _latest_action(session, job)
            if job.status == MineJobStatus.RUNNING or (
                action is not None and action.status in OPEN_ACTION
            ):
                _invalidate(session, job, "Turtle connection changed; confirm Resume")
        session.commit()


def _loader(tick: MineTick) -> tuple[Literal["left", "right"], str] | None:
    allowed = get_settings().mining_chunk_loaders
    if tick.left in allowed and tick.left_locked and tick.right == PICKAXE:
        return "left", tick.left
    if tick.right in allowed and tick.right_locked and tick.left == PICKAXE:
        return "right", tick.right
    return None


def live_blocker(tick: MineTick | None) -> str | None:
    if not get_settings().mining_chunk_loaders:
        return "No supported chunk loader configured on this server"
    if tick is None:
        return "Waiting for live mining telemetry"
    if tick.journal_protocol != 2 or tick.journal_id is None:
        return "Update the turtle controller to use the durable Mine journal"
    if not tick.journal_ok or (
        tick.receipt and tick.receipt.journal_id != tick.journal_id
    ):
        return "Turtle action journal unavailable"
    if not tick.available:
        return "Turtle is busy"
    if _loader(tick) is None:
        return "Equip a diamond pickaxe and a supported, locked chunk loader"
    return None


def summarize(job: MineJob) -> dict:
    reason = job.reason
    plan = _plan(job.kind, job.plan_json)
    if isinstance(plan, MinePlan) and plan.prospecting:
        reason = (
            f"Prospecting Y {plan.prospecting.y}, radius {plan.prospecting.radius}"
            f" — {reason}"
        )
    if job.kind == "quarry":
        progress = QuarryProgress.model_validate_json(job.progress_json)
        reason += (
            f" — {progress.clear} verified clear, {progress.protected} protected or excluded, "
            f"{job.target_total - progress.cursor} unresolved"
        )
    elif job.access_json:
        approval = _access(job.access_json)
        charged = len(MineRuntime.model_validate_json(job.runtime_json).charged_access)
        reason += f" — access {charged}/{approval.corridor.dig_budget} digs charged"
    return {
        "id": job.id,
        **({"name": job.name} if job.name is not None else {}),
        "computer_id": job.computer_id,
        "status": job.status.value,
        "reason": reason,
        "kind": job.kind,
        "home": {"x": job.home_x, "y": job.home_y, "z": job.home_z},
        "total": job.target_total,
        "mined": job.mined,
        "skipped": job.skipped,
        "deposit_point": loads(job.runtime_json).get("deposit_point"),
    }


def target_region(job: MineJob) -> dict:
    plan = _plan(job.kind, job.plan_json)
    if isinstance(plan, MinePlan):
        if job.status == MineJobStatus.CANCELLED:
            return {"runs": []}
        resolved = {
            cell.cell()
            for cell in MineProgress.model_validate_json(job.progress_json).resolved
        }
        cells = sorted((y, z, x, x) for x, y, z in plan.target_cells - resolved)
        intervals = merge_intervals((cells,))
    elif plan.runs is not None:
        return {"runs": plan.runs}
    else:

        def chunk_intervals(chunk):
            x, z = chunk
            for y in range(plan.min_y, plan.max_y + 1):
                for row in range(z * CHUNK_SIZE, (z + 1) * CHUNK_SIZE):
                    yield y, row, x * CHUNK_SIZE, (x + 1) * CHUNK_SIZE - 1

        intervals = merge_intervals(map(chunk_intervals, plan.chunk_keys))
    return {
        "runs": [
            {"y": y, "z": z, "min_x": lower, "max_x": upper}
            for y, z, lower, upper in intervals
        ]
    }


def target_bounds(job: MineJob) -> dict:
    """Inclusive bounds of the original plan, even after its targets are resolved."""
    plan = _plan(job.kind, job.plan_json)
    if isinstance(plan, QuarryPlan) and plan.runs is None:
        x, z = zip(*plan.chunk_keys)
        return {
            "lower": MinePoint(x=min(x) * CHUNK_SIZE, y=plan.min_y, z=min(z) * CHUNK_SIZE),
            "upper": MinePoint(
                x=(max(x) + 1) * CHUNK_SIZE - 1,
                y=plan.max_y,
                z=(max(z) + 1) * CHUNK_SIZE - 1,
            ),
        }
    if isinstance(plan, MinePlan):
        points = iter(plan.target_cells)
    else:
        points = (
            (x, run.y, run.z) for run in plan.runs for x in (run.min_x, run.max_x)
        )
    x0, y0, z0 = x1, y1, z1 = next(points)
    for x, y, z in points:
        x0, y0, z0 = min(x0, x), min(y0, y), min(z0, z)
        x1, y1, z1 = max(x1, x), max(y1, y), max(z1, z)
    return {"lower": MinePoint(x=x0, y=y0, z=z0), "upper": MinePoint(x=x1, y=y1, z=z1)}


def _require_exclusive_mining(session, computer_id):
    from app.services.build_runtime import unfinished_build

    if unfinished_build(session, computer_id):
        raise HTTPException(409, "Finish or cancel Build before mining")
    exploration = session.get(ExplorationJob, computer_id)
    if exploration and exploration.status == "running":
        raise HTTPException(409, "Pause exploration before mining")


def _checked_assignment(session, scope, data, tick):
    device = require_mining_device(session, scope, data.computer_id)
    _require_exclusive_mining(session, device.id)
    if unfinished_mine(session, device.id):
        raise HTTPException(409, "Turtle already has an unfinished Mine")
    blocker = live_blocker(tick)
    if blocker:
        raise HTTPException(409, blocker)
    if tick.free_slots < 2 or (type(tick.fuel) is int and tick.fuel < 3):
        raise HTTPException(409, "Unload and refuel the turtle before confirming Mine")
    if data.deposit_point is not None and tick.deposit_protocol != 1:
        raise HTTPException(
            409, "Update the turtle controller to enable mining deposits"
        )
    if data.deposit_point is not None and data.deposit_point == data.expected_home:
        raise HTTPException(
            422, "Deposit point must identify a container, not the turtle home"
        )
    if tick.pose.cell() != data.expected_home.cell() or (
        (device.x, device.y, device.z, device.direction)
        != (*tick.pose.cell(), tick.pose.direction)
    ):
        raise HTTPException(409, "Turtle pose changed; confirm its new home")
    return device


def preview_mine_access(
    session: Session, scope: Scope, data: CreateMine, tick: MineTick
):
    scope = _refresh_scope(session, scope)
    device = _checked_assignment(session, scope, data, tick)
    job = prepare_mine_job(
        session,
        scope,
        device.id,
        data.selection,
        data.expected_home,
        permitted_types=PERMITTED_TYPES,
    )
    preview, _ = _preview_for_job(
        session, scope, job, _plan(job.kind, job.plan_json), tick
    )
    return preview


def _preview_for_job(session, scope, job, plan, tick):
    occupied = _occupied(
        session, job.org_id, job.world_id, job.dimension, job.computer_id
    )
    return preview_access(session, scope, plan, tick.pose.cell(), tick.fuel, occupied)


def _quarry_entry_hint(session, scope, plan, device, tick):
    home = tick.pose.cell()
    occupied = _occupied(
        session, device.org_id, device.world_id, device.dimension, device.id
    )
    observed = observed_near_home(session, scope, home)
    fuel = float("inf") if tick.fuel == "unlimited" else tick.fuel
    return estimate_entry(plan, home, observed, occupied, fuel)


def preview_quarry_entry(session, scope, data, tick):
    scope = _refresh_scope(session, scope)
    device = _checked_assignment(session, scope, data, tick)
    target, _ = _quarry_entry_hint(session, scope, data.plan, device, tick)
    if target is None:
        return {
            "entry": None,
            "reason": "No known mapped air approach; live entry is unverified",
        }
    return {
        "entry": MinePoint(x=target[0], y=target[1], z=target[2]),
        "reason": "Estimated approach from the current pose and scoped map; live verification required",
    }


def create_mine(
    session: Session,
    scope: Scope,
    data: CreateMine | CreateQuarry | CreateProspecting,
    tick: MineTick | None,
):
    from app.services.build_runtime import build_reservations

    lock_mining(session, scope.user.org_id)
    scope = _refresh_scope(session, scope)
    device = _checked_assignment(session, scope, data, tick)

    if isinstance(data, CreateProspecting):
        requested = prospecting_plan(data)
        job = MineJob(
            computer_id=device.id,
            owner_id=device.owner_id,
            confirmed_by_id=scope.user.id,
            org_id=scope.user.org_id,
            world_id=scope.world_id,
            dimension=scope.dimension,
            home_x=data.expected_home.x,
            home_y=data.expected_home.y,
            home_z=data.expected_home.z,
            plan_json=requested.model_dump_json(),
            target_total=len(requested.target_cells),
        )
    elif isinstance(data, CreateQuarry):
        unsupported = data.plan.block_policy.include - PERMITTED_TYPES
        if unsupported:
            raise HTTPException(
                422, f"Unsupported or protected Quarry block: {min(unsupported)}"
            )
        requested = data.plan
        entry_hint, approach_hint = _quarry_entry_hint(
            session, scope, requested, device, tick
        )
        job = MineJob(
            computer_id=device.id,
            owner_id=device.owner_id,
            confirmed_by_id=scope.user.id,
            org_id=scope.user.org_id,
            world_id=scope.world_id,
            dimension=scope.dimension,
            home_x=data.expected_home.x,
            home_y=data.expected_home.y,
            home_z=data.expected_home.z,
            kind="quarry",
            plan_json=requested.model_dump_json(),
            target_total=requested.volume,
            progress_json=QuarryProgress(
                entry_hint=entry_hint, approach_hint=approach_hint
            ).model_dump_json(),
        )
    else:
        job = prepare_mine_job(
            session,
            scope,
            device.id,
            data.selection,
            data.expected_home,
            permitted_types=PERMITTED_TYPES,
        )
        requested = _plan(job.kind, job.plan_json)
        job.target_total = len(requested.target_cells)
        if isinstance(data, CreateMineWithAccess) and data.confirmed_access is not None:
            preview, approval = _preview_for_job(session, scope, job, requested, tick)
            if preview.corridor != data.confirmed_access:
                raise HTTPException(
                    409, "Access proposal changed; preview and approve it again"
                )
            job.access_json = approval.model_dump_json()
    corridor = _reserved_corridor(job)
    for reserved in build_reservations(session, job.org_id, job.world_id, job.dimension):
        if _home(job) in reserved or corridor & reserved or _corridor_intersects(reserved, requested):
            raise HTTPException(409, "Mine overlaps an unfinished Build reservation")
    if data.deposit_point is not None and (
        _corridor_intersects(frozenset({data.deposit_point.cell()}), requested)
        or data.deposit_point.cell() in corridor
    ):
        raise HTTPException(
            422, "Deposit container overlaps the mining selection or access"
        )
    existing_jobs = session.exec(
        _open_jobs().filter_by(
            org_id=job.org_id, world_id=job.world_id, dimension=job.dimension
        )
    )
    for existing in existing_jobs:
        other_plan = _plan(existing.kind, existing.plan_json)
        other_corridor = _reserved_corridor(existing)
        homes = _home(job), _home(existing)
        if (
            _corridor_intersects(frozenset({homes[0]}), other_plan)
            or _corridor_intersects(frozenset({homes[1]}), requested)
            or homes[0] == homes[1]
            or homes[0] in other_corridor
            or homes[1] in corridor
        ):
            raise HTTPException(
                409, "Mine home overlaps an unfinished Mine reservation"
            )
        if (
            _overlaps(requested, other_plan)
            or _corridor_intersects(corridor, other_plan)
            or _corridor_intersects(other_corridor, requested)
            or not corridor.isdisjoint(other_corridor)
        ):
            raise HTTPException(
                409, "Mine selection or access overlaps an unfinished Mine"
            )
    side, item = _loader(tick)
    job.runtime_json = MineRuntime(
        pose=tick.pose,
        loader_side=side,
        loader_item=item,
        deposit_point=(
            MinePoint.model_validate(data.deposit_point.model_dump())
            if data.deposit_point is not None else None
        ),
    ).model_dump_json()
    job.reason = "Confirmed; press Resume to start"
    if isinstance(data, (CreateMine, CreateQuarry)):
        job.name = data.name
    session.add(job)
    session.commit()
    return summarize(job)


def _refresh_scope(session: Session, scope: Scope) -> Scope:
    # A live probe can yield to user/role changes while the request is in
    # flight. The transaction making the reservation uses current authority.
    actor = session.get(User, scope.user.id)
    if actor is None or not actor.enabled or actor.org_id != scope.user.org_id:
        raise HTTPException(403, "Mining access changed")
    return get_scope(session, actor, scope.world_id, scope.dimension)


def require_mine_job(session: Session, scope: Scope, job_id: int) -> MineJob:
    job = session.get(MineJob, job_id)
    if job is None or job.deleted or (job.org_id, job.world_id, job.dimension) != (
        scope.user.org_id,
        scope.world_id,
        scope.dimension,
    ):
        raise HTTPException(404, "Mine job not found")
    device = require_mining_device(session, scope, job.computer_id)
    if job.owner_id != device.owner_id:
        raise HTTPException(409, "Mine turtle ownership changed")
    return job


def set_mine_deposit(session, scope, job_id, point, tick):
    lock_mining(session, scope.user.org_id)
    scope = _refresh_scope(session, scope)
    job = require_mine_job(session, scope, job_id)
    latest = _latest_action(session, job)
    if job.status not in (MineJobStatus.PAUSED, MineJobStatus.SERVICING) or (
        latest is not None and latest.status in OPEN_ACTION
    ):
        raise HTTPException(
            409, "Pause Mine and settle its outstanding action before editing the deposit"
        )
    blocker = live_blocker(tick)
    if blocker:
        raise HTTPException(409, blocker)
    if point is not None:
        if tick.deposit_protocol != 1:
            raise HTTPException(
                409, "Update the turtle controller to enable mining deposits"
            )
        plan = _plan(job.kind, job.plan_json)
        if (
            point.cell() == _home(job)
            or _corridor_intersects(frozenset({point.cell()}), plan)
            or point.cell() in _reserved_corridor(job)
        ):
            raise HTTPException(
                422, "Deposit container overlaps the home, mining selection or access"
            )
    state = MineRuntime.model_validate_json(job.runtime_json)
    state.deposit_point, state.deposit_done = point, False
    job.runtime_json = state.model_dump_json()
    job.reason = "Deposit updated; confirm Resume"
    session.commit()
    return summarize(job)


def control_mine(session, scope, job_id, action, tick):
    lock_mining(session, scope.user.org_id)
    scope = _refresh_scope(session, scope)
    job = require_mine_job(session, scope, job_id)
    if job.status in FINISHED:
        return summarize(job)
    latest = _latest_action(session, job)
    outstanding = latest is not None and latest.status in OPEN_ACTION
    if action == "cancel":
        job.status = (
            MineJobStatus.CANCELLING if outstanding else MineJobStatus.CANCELLED
        )
        job.reason = (
            "Waiting to settle outstanding action" if outstanding else "Cancelled"
        )
    elif job.status == MineJobStatus.CANCELLING:
        raise HTTPException(409, "Mine cancellation is already settling")
    elif action == "pause":
        _pause(job, "Paused by operator")
    elif job.status != MineJobStatus.RUNNING:
        _require_exclusive_mining(session, job.computer_id)
        blocker = live_blocker(tick)
        if blocker:
            raise HTTPException(409, blocker)
        if outstanding:
            raise HTTPException(409, "Waiting to reconcile outstanding action")
        state = MineRuntime.model_validate_json(job.runtime_json)
        if _loader(tick) != (state.loader_side, state.loader_item):
            raise HTTPException(409, "Confirmed chunk loader or lock changed")
        home = _home(job)
        # Preserve the last obstruction for jobs written by older servers.
        if latest and latest.result_json:
            recorded = loads(latest.result_json)
            if recorded.get("status") in ("blocked", "stopped"):
                issued = MineInstruction.model_validate_json(latest.request_json)
                _remember_return_obstruction(
                    state, issued, MineResult.model_validate(recorded)
                )
        occupied = _occupied(
            session, job.org_id, job.world_id, job.dimension, job.computer_id
        )
        if tick.pose.cell() != home and home not in _possible_return(
            tick.pose.cell(), state, occupied
        ):
            raise HTTPException(409, "No surveyed return route home from this pose")
        if state.deposit_point is not None and tick.deposit_protocol != 1:
            raise HTTPException(
                409, "Update the turtle controller to enable mining deposits"
            )
        if (
            tick.free_slots < 2
            and tick.pose.cell() == home
            and state.deposit_point is None
        ):
            raise HTTPException(409, "Unload inventory before resuming")
        if type(tick.fuel) is int and tick.fuel < 3 and tick.pose.cell() == home:
            raise HTTPException(409, "Refuel before resuming")
        state.pose = tick.pose
        # Recheck a real return route before resuming remote digs from a
        # previously paused position. This passage never digs or uses a shortcut
        # through blocks that have not already been observed as air.
        state.returning = (
            state.returning
            if state.deposit_point and state.returning in ("service", "complete")
            else "resume"
            if tick.pose.cell() != home
            else None
        )
        state.recheck_return = tick.pose.cell() != home
        state.run_id = uuid4().hex
        if job.kind == "quarry":
            progress = QuarryProgress.model_validate_json(job.progress_json)
            progress.candidate = None
            progress.approach_inspections = 0
            if progress.cursor == 0 and not (
                progress.excavated or progress.ambiguous_dig
            ):
                progress.start_offset = None
            job.progress_json = progress.model_dump_json()
        plan = _plan(job.kind, job.plan_json)
        if job.kind == "quarry" or job.access_json or (
            isinstance(plan, MinePlan) and plan.prospecting
        ):
            state.observations = {
                cell: name for cell, name in state.observations.items() if name in AIR
            }
        state.access_air_checks = None
        job.runtime_json = state.model_dump_json()
        job.status, job.reason = (
            MineJobStatus.RUNNING,
            "Checking live pose and return route",
        )
    session.commit()
    return summarize(job)


def mine_recovery(session, scope, job_id):
    job = require_mine_job(session, scope, job_id)
    action = _latest_action(session, job)
    if action is None or action.status != MineActionStatus.UNCERTAIN:
        raise HTTPException(409, "No uncertain Mine action to resolve")
    issued = MineInstruction.model_validate_json(action.request_json)
    return {
        "job_token": job.protocol_id,
        "sequence": action.sequence,
        "kind": issued.kind,
        "action_token": issued.action_token,
        "target": issued.target,
        "evidence": loads(action.result_json) if action.result_json else None,
    }


def abandon_uncertain_action(session, scope, job_id, data: ResolveMineAction, tick):
    lock_mining(session, scope.user.org_id)
    scope = _refresh_scope(session, scope)
    job = require_mine_job(session, scope, job_id)
    action = _latest_action(session, job)
    if (
        not action
        or action.status != MineActionStatus.UNCERTAIN
        or (job.protocol_id, action.sequence) != (data.job_token, data.sequence)
        or job.status not in (MineJobStatus.PAUSED, MineJobStatus.CANCELLING)
    ):
        raise HTTPException(409, "Mine recovery evidence changed")
    if (
        tick.journal_protocol != 2
        or not tick.available
        or tick.quiescent_for != f"{job.protocol_id}:{action.sequence}"
    ):
        raise HTTPException(
            409, "The updated controller must be quiescent to resolve an action"
        )
    issued = MineInstruction.model_validate_json(action.request_json)
    if issued.action_token != data.action_token:
        raise HTTPException(409, "Mine recovery evidence changed")
    state = MineRuntime.model_validate_json(job.runtime_json)
    state.pose = tick.pose
    if issued.kind == "move":
        state.return_obstructions.add(issued.target.cell())
    if issued.kind == "dig":
        if issued.access:
            if issued.target.cell() not in state.charged_access:
                state.charged_access.append(issued.target.cell())
        elif job.kind == "quarry":
            progress = QuarryProgress.model_validate_json(job.progress_json)
            progress.ambiguous_dig = True
            progress.candidate = None
            job.progress_json = progress.model_dump_json()
        else:
            progress = MineProgress.model_validate_json(job.progress_json)
            if all(entry.cell() != issued.target.cell() for entry in progress.resolved):
                _skip(
                    progress,
                    issued.target,
                    "Operator abandoned an ambiguous dig; never retry",
                )
                job.skipped += 1
            job.progress_json = progress.model_dump_json()
    job.runtime_json = state.model_dump_json()
    action.status = MineActionStatus.FAILED
    action.result_json = dumps(
        {
            "resolution": "operator_abandoned",
            "resolved_by": scope.user.id,
            "pose": tick.pose.model_dump(),
            "prior_evidence": action.result_json,
        }
    )
    if job.status == MineJobStatus.CANCELLING:
        job.status = MineJobStatus.CANCELLED
        job.reason = "Cancelled after operator resolved the outstanding action"
    else:
        _pause(job, "Operator abandoned the uncertain action; confirm Resume")
    session.commit()
    return summarize(job)


def pause_for_manual(computer_id: int, org_id: int):
    with Session(get_engine()) as session:
        lock_mining(session, org_id)
        job = unfinished_mine(session, computer_id)
        if not job:
            return
        action = _latest_action(session, job)
        if job.status == MineJobStatus.RUNNING:
            _pause(job, "Paused for manual control")
        session.commit()
        if action is not None and action.status in OPEN_ACTION:
            raise HTTPException(
                409, "Mine paused; wait for its outstanding action to settle"
            )


def _skip(progress, target, reason):
    progress.resolved.append(
        MineCellProgress(
            x=target.x, y=target.y, z=target.z, outcome="skipped", reason=reason
        )
    )


def _expected_result(instruction, result):
    pose = instruction.expected
    if result.status != "ok":
        return pose
    if instruction.kind == "move":
        return MinePose(**instruction.target.model_dump(), direction=pose.direction)
    if instruction.kind in ("turn_left", "turn_right"):
        offset = -1 if instruction.kind == "turn_left" else 1
        heading = HEADINGS[(HEADINGS.index(pose.direction) + offset) % 4]
        return MinePose(x=pose.x, y=pose.y, z=pose.z, direction=heading)
    return pose


def _advance_quarry(progress: QuarryProgress, *, clear: bool):
    if clear:
        progress.clear += 1
    else:
        progress.protected += 1
    progress.candidate = None
    progress.excavated = False
    progress.ambiguous_dig = False
    progress.approach_inspections = 0


def _settle_quarry_target(job, plan, progress, instruction, result):
    if instruction.kind not in ("inspect", "dig") or result.status == "stopped":
        return
    cell = instruction.target.cell()
    if (
        progress.start_offset is None and progress.cursor == 0
    ) or cell != progress.next_cell(plan):
        if instruction.kind == "inspect":
            progress.approach_inspections += 1
            if result.status != "ok":
                _pause(
                    job, "Checked Quarry approach inspection blocked; confirm Resume"
                )
        return
    clear = result.observed in AIR and not result.hazard
    if instruction.kind == "dig":
        progress.candidate = None
        if result.status == "ok":
            job.mined += 1
            progress.excavated = True
            if not clear:
                _pause(
                    job,
                    "Excavated Quarry cell did not verify clear; recheck before continuing",
                )
                return
    if clear:
        _advance_quarry(progress, clear=True)
    elif progress.excavated or progress.ambiguous_dig:
        _pause(job, "Excavated Quarry cell still obstructed; it will not be dug again")
    elif result.observed and (
        result.hazard
        or not matches_quarry_target(
            plan,
            cell,
            result.observed,
            permitted_types=PERMITTED_TYPES,
            protected_cells=frozenset(),
        )
    ):
        _advance_quarry(progress, clear=False)
    elif result.status == "ok" and result.observed:
        progress.candidate = result.observed
    else:
        _pause(job, "Checked Quarry action blocked; confirm Resume to replan")


def _remember_return_obstruction(state, instruction, result):
    if instruction.kind != "move" or result.pose != instruction.expected:
        return
    if result.status == "blocked" or (
        result.status == "stopped"
        and result.observed is not None
        and (result.hazard or result.observed not in AIR)
    ):
        state.return_obstructions.add(instruction.target.cell())


def _settle(session, device, job, journal, state, plan, progress, result):
    instruction = MineInstruction.model_validate_json(journal.request_json)
    named_target = instruction.target
    observations = []
    recorded = result.model_dump_json()
    if journal.status == MineActionStatus.UNCERTAIN and journal.result_json:
        if journal.result_json == recorded:
            return observations
        if (
            result.status == "uncertain"
            and not result.rechecked
            and loads(journal.result_json).get("rechecked")
        ):
            return observations
    at_expected_pose = _expected_result(instruction, result) == result.pose
    if result.status == "uncertain" or (
        not at_expected_pose and result.status != "stopped"
    ):
        journal.status = MineActionStatus.UNCERTAIN
        journal.result_json = recorded
        _pause(job, "Action outcome uncertain; waiting for recovery evidence")
        # The Lua journal may re-inspect a dig at the same pose, but even air
        # alone does not prove that the native action ran before a failure.
    else:
        journal.status = (
            MineActionStatus.SUCCEEDED
            if result.status == "ok"
            else MineActionStatus.FAILED
        )
        journal.result_json = recorded
        state.pose = result.pose
        _remember_return_obstruction(state, instruction, result)
        if result.status == "stopped":
            if (
                instruction.access
                and result.unexecuted
                and named_target.cell() in state.charged_access
            ):
                state.charged_access.remove(named_target.cell())
            _pause(job, "Turtle stopped before executing the action")
        elif instruction.kind == "unload":
            if result.status != "ok":
                _pause(
                    job,
                    result.reason
                    or "Deposit container unavailable, full, or unverifiable",
                )
            else:
                state.deposit_done = result.deposit_done
                job.reason = "Depositing mined resources"
        elif instruction.return_check:
            if result.status != "ok" or result.observed not in AIR or result.hazard:
                _pause(
                    job,
                    "Previous return trail is still obstructed; no digging on return",
                )
            else:
                state.return_obstructions.discard(named_target.cell())
        elif instruction.access:
            if result.status != "ok" or result.observed not in AIR or result.hazard:
                _pause(
                    job,
                    "Access dig did not verify clear; charged cell will not be dug again",
                )
        elif isinstance(plan, QuarryPlan) and instruction.kind in ("inspect", "dig"):
            _settle_quarry_target(job, plan, progress, instruction, result)
        elif instruction.kind == "dig" and result.status == "ok":
            state.deposit_done = False
            progress.resolved.append(
                MineCellProgress(
                    **named_target.model_dump(),
                    outcome="mined",
                    reason=""
                    if result.observed in AIR and not result.hazard
                    else "Space not verified clear",
                )
            )
            if result.observed not in AIR or result.hazard:
                _pause(job, "Mine target did not verify clear after digging")
        elif instruction.kind == "dig":
            _skip(progress, named_target, "Live block changed or the dig was blocked")
            _pause(job, "Live dig was blocked; confirm Resume to continue")
        elif result.status == "blocked":
            _pause(job, "Checked route blocked; confirm Resume to replan")
    can_place_observation = result.pose == instruction.expected or (
        instruction.kind == "move" and at_expected_pose
    )
    if named_target and result.observed and can_place_observation:
        cell = named_target.cell()
        cell_key = key(cell)
        if cell_key in state.observations or len(state.observations) < MAX_SURVEY_CELLS:
            # Distinguish a hazard even if the inspection reports a mineable
            # block ID (e.g. a waterlogged block).
            state.observations[cell_key] = (
                "hazard" if result.hazard else result.observed
            )
        if (
            isinstance(plan, MinePlan)
            and instruction.kind == "inspect"
            and not instruction.return_check
            and result.status == "ok"
            and cell in plan.target_cells
            and (
                result.hazard
                or not matches_mine_target(
                    plan, cell, result.observed, permitted_types=PERMITTED_TYPES
                )
            )
            and all(resolved.cell() != cell for resolved in progress.resolved)
        ):
            _skip(progress, named_target, "Air, changed block type, or protected block")
        try:
            with session.begin_nested():
                observations = [
                    serialize(row)
                    for row in store_observations(
                        session,
                        device,
                        [
                            BlockCreate(
                                **named_target.model_dump(),
                                name=result.observed,
                                state=result.observed_state,
                            )
                        ],
                        skip_occupied=True,
                    )
                ]
        except HTTPException as error:
            if error.status_code != 409:
                raise
            _pause(job, str(error.detail))
    return observations


def _next_instruction(session, job, state, plan, progress, tick, last):
    if state.deposit_point is not None and tick.deposit_protocol != 1:
        _pause(job, "Update the turtle controller to enable mining deposits")
        return None
    current = state.pose.cell()
    home = _home(job)
    quarry = isinstance(plan, QuarryPlan)
    prospecting = isinstance(plan, MinePlan) and plan.prospecting is not None
    if prospecting and plan.prospecting.contains(current) and all(
        entry.cell() != current for entry in progress.resolved
    ):
        _skip(progress, state.pose, "Verified turtle position is clear")
    if quarry:
        sweep_target = progress.next_cell(plan)
        complete = sweep_target is None
    else:
        targets = plan.target_cells - {cell.cell() for cell in progress.resolved}
        complete = not targets
    if complete:
        state.returning = "complete"
    # Exact scope for known device coordinates even when the owner is different.
    occupied = _occupied(
        session, job.org_id, job.world_id, job.dimension, job.computer_id
    )
    # The held pose and the verified original home are traversable trail nodes.
    # Every translation still re-inspects its destination on the turtle.
    if len(state.observations) < MAX_SURVEY_CELLS or key(current) in state.observations:
        state.observations[key(current)] = "minecraft:air"
    if (
        quarry
        and not state.returning
        and not trim_quarry_survey(state.observations, current, home, occupied)
    ):
        _pause(job, "Quarry survey limit reached without a retained return route")
        return None
    outward = routes(current, state.observations, occupied)
    return_routes = (
        _possible_return(current, state, occupied)
        if home not in outward and state.returning and state.recheck_return
        else outward
    )
    if home not in return_routes:
        _pause(job, "Verified return route home is obstructed")
        return None
    fuel = float("inf") if tick.fuel == "unlimited" else tick.fuel
    return_length, first = return_routes[home]
    if return_length > fuel:
        _pause(job, "Insufficient fuel for the return route")
        return None
    if not state.returning and (tick.free_slots < 2 or fuel < return_length + 3):
        state.returning = "service"
    expected_type = None
    access_dig = False
    access_survey = False
    return_check = False
    depositing = (
        state.returning in ("complete", "service")
        and state.deposit_point is not None
        and not state.deposit_done
    )
    if depositing:
        step = deposit_step(
            current,
            state.deposit_point.cell(),
            state.observations,
            occupied,
            outward,
            routes(home, state.observations, occupied),
            fuel,
        )
        if step is None:
            _pause(
                job,
                "Deposit container inaccessible within inspected-air survey/fuel bounds; no digging",
            )
            return None
        kind, target = step.kind, step.target
        job.reason = "Approaching deposit container through inspected air"
    elif state.returning:
        if current == home:
            state.recheck_return = False
            if state.returning == "complete":
                job.status, job.reason = (
                    MineJobStatus.COMPLETED,
                    f"{job.kind.capitalize()} complete at home",
                )
            elif (
                (
                    state.returning == "resume"
                    or state.deposit_point
                    and state.deposit_done
                )
                and tick.free_slots >= 2
                and fuel >= 3
            ):
                state.returning = None
                state.deposit_done = False
                job.reason = "Return route verified at home; resuming Mine"
            else:
                job.status, job.reason = (
                    MineJobStatus.SERVICING,
                    "Deposit finished; retained supplies/fuel still need space or refuelling at home, then Resume"
                    if state.deposit_point
                    else "Unload and refuel at home, then Resume",
                )
            return None
        target = first
        return_check = first in state.return_obstructions
        kind = "inspect" if return_check else "move"
        job.reason = "Returning home through inspected air"
    else:
        if prospecting:
            homeward = routes(home, state.observations, occupied)
            resolved = {entry.cell() for entry in progress.resolved}
            step = choose_prospecting_step(
                plan,
                current,
                state.observations,
                occupied,
                resolved,
                outward,
                homeward,
                fuel,
            )
            if step is None:
                _pause(
                    job,
                    "No safe prospecting frontier within radius, live survey and fuel bounds; "
                    "reach the chosen Y through air or inspect remaining obstructions",
                )
                return None
        elif quarry:
            step = None
            seeking_entry = (
                progress.start_offset is None
                and progress.cursor == 0
                and not (
                    progress.candidate or progress.excavated or progress.ambiguous_dig
                )
            )
            if seeking_entry:
                homeward = routes(home, state.observations, occupied)
                entry = reachable_top_face(
                    plan,
                    outward,
                    homeward,
                    state.observations,
                    occupied,
                    fuel,
                )
                if entry:
                    sweep_target, _ = entry
                    progress.start_offset = plan.top_offset(sweep_target)
                    progress.approach_inspections = 0
                    seeking_entry = False
                else:
                    step = approach_entry(
                        plan,
                        progress,
                        current,
                        home,
                        state.observations,
                        occupied,
                        outward,
                        homeward,
                        fuel,
                    )
            elif progress.start_offset is None:
                # Persist the original sweep order for jobs with saved work.
                progress.start_offset = 0
            if not seeking_entry and (
                sweep_target == current or sweep_target in occupied
            ):
                # The verified turtle pose cannot contain another block.
                # Another registered device's cell is reserved and protected.
                if (
                    progress.excavated or progress.ambiguous_dig
                ) and sweep_target != current:
                    _pause(job, "Another device occupies the excavated Quarry cell")
                    return None
                _advance_quarry(progress, clear=sweep_target == current)
                return None
            if not seeking_entry:
                step = choose_quarry_target(
                    current,
                    sweep_target,
                    state.observations,
                    occupied,
                    outward,
                    home,
                    fuel,
                    progress.candidate,
                )
            if step is None or (
                step.kind == "inspect"
                and (seeking_entry or step.target != sweep_target)
                and progress.approach_inspections >= MAX_APPROACH_INSPECTIONS
            ):
                _pause(
                    job,
                    "No verified Quarry entry within survey bounds"
                    if seeking_entry
                    else f"No safe route to Quarry cell {sweep_target} within survey bounds",
                )
                return None
        else:
            approval = _access(job.access_json)
            homeward = routes(home, state.observations, occupied)
            step = choose_target(
                current,
                state.observations,
                occupied,
                outward,
                homeward,
                targets,
                fuel,
                survey_frontier=approval is None,
            )
            if step is None and approval:
                kept = plan.selection.kept_cells
                charged = set(state.charged_access)
                proposed = None
                if (
                    state.access_air_checks is None
                    or state.access_air_checks >= ACCESS_LIVE_SURVEY_LIMIT
                ):
                    proposed = next_access_step(
                        approval,
                        current,
                        targets,
                        state.observations,
                        occupied,
                        kept,
                        charged,
                        tick.fuel,
                        return_length,
                    )
                    if state.access_air_checks is None and (
                        proposed is None or proposed.kind == "dig"
                    ):
                        state.access_air_checks = 0
                if (
                    state.access_air_checks is not None
                    and state.access_air_checks < ACCESS_LIVE_SURVEY_LIMIT
                ):
                    step = choose_target(
                        current,
                        state.observations,
                        occupied,
                        outward,
                        homeward,
                        targets,
                        fuel,
                    )
                    if step:
                        access_survey = step.kind == "inspect"
                    else:
                        state.access_air_checks = ACCESS_LIVE_SURVEY_LIMIT
                if step is None:
                    step = proposed or next_access_step(
                        approval,
                        current,
                        targets,
                        state.observations,
                        occupied,
                        kept,
                        charged,
                        tick.fuel,
                        return_length,
                    )
                if step is None:
                    _pause(
                        job,
                        "No safe route within approved access and remaining fuel or dig budget",
                    )
                    return None
                access_dig = step.kind == "dig"
                if access_dig and (
                    step.target in plan.target_cells
                    or not matches_approved_access(
                        approval,
                        step.target,
                        step.block_type,
                        permitted_host_types=HOST_TYPES,
                        kept_cells=kept,
                        protected_cells=occupied,
                        charged_cells=charged,
                    )
                ):
                    _pause(job, "Live block no longer matches the approved access host")
                    return None
        if step is None:
            _pause(
                job,
                f"No safe route to {len(targets)} remaining targets within survey bounds",
            )
            return None
        kind, target, expected_type = step.kind, step.target, step.block_type
        if (
            kind == "dig"
            and prospecting
            and not matches_prospecting_target(
                plan, target, expected_type, occupied, resolved
            )
        ):
            _pause(job, "Prospecting dig is outside the approved exact-Y policy")
            return None
        if (
            kind == "dig"
            and quarry
            and (
                seeking_entry
                or target != sweep_target
                or not matches_quarry_target(
                    plan,
                    target,
                    expected_type,
                    permitted_types=PERMITTED_TYPES,
                    protected_cells=occupied,
                )
            )
        ):
            _pause(job, f"Quarry cell {target} no longer matches its confirmed policy")
            return None
        if (
            kind == "dig"
            and not quarry
            and not access_dig
            and not matches_mine_target(
                plan,
                target,
                expected_type,
                permitted_types=PERMITTED_TYPES,
            )
        ):
            _skip(
                progress,
                MinePoint(x=target[0], y=target[1], z=target[2]),
                "Air, changed block type, or protected block",
            )
            return None
        label = "Access dig" if access_dig else kind.capitalize()
        job.reason = f"{label} at {target[0]}, {target[1]}, {target[2]}"
    point = MinePoint(x=target[0], y=target[1], z=target[2])
    heading = facing(current, target)
    if heading and heading != state.pose.direction:
        offset = (HEADINGS.index(heading) - HEADINGS.index(state.pose.direction)) % 4
        kind, point, expected_type = (
            "turn_left" if offset == 3 else "turn_right",
            None,
            None,
        )
        access_dig = False
        return_check = False
    if access_dig:
        state.charged_access.append(target)
        state.access_air_checks = None
    if access_survey and kind == "inspect":
        state.access_air_checks += 1
    instruction = MineInstruction(
        job_id=job.id,
        sequence=last.sequence + 1 if last else 1,
        kind=kind,
        expected=state.pose,
        target=point,
        block_type=expected_type,
        expires_at_ms=int((time() + ACTION_SECONDS) * 1000),
        boot_id=tick.boot_id,
        run_id=state.run_id,
        access=access_dig,
        job_token=job.protocol_id,
        action_token=uuid4().hex,
        journal_id=tick.journal_id,
        previous=tick.receipt,
        return_check=return_check,
    )
    session.add(
        MineAction(
            job_id=job.id,
            sequence=instruction.sequence,
            request_json=instruction.model_dump_json(),
        )
    )
    return instruction


def _receipt_key(receipt):
    return (
        receipt.job_id,
        receipt.sequence,
        receipt.job_token,
        receipt.action_token,
        receipt.journal_id,
    )


def _matches_receipt(issued, receipt):
    return (
        issued is not None
        and issued.job_token is not None
        and issued.action_token is not None
        and issued.journal_id is not None
        and receipt is not None
        and _receipt_key(issued) == _receipt_key(receipt)
    )


def _acknowledgement(receipt):
    return MineReceipt(
        job_id=receipt.job_id,
        sequence=receipt.sequence,
        job_token=receipt.job_token,
        action_token=receipt.action_token,
        journal_id=receipt.journal_id,
    ).model_dump()


def mine_tick(device: Computer, tick: MineTick, *, executor_idle: bool):
    with Session(get_engine()) as session:
        if not unfinished_mine(session, device.id):
            response = {"active": False}
            if tick.result:
                job = session.get(MineJob, tick.result.job_id)
                if job and job.computer_id == device.id and job.status in FINISHED:
                    action = session.get(MineAction, (job.id, tick.result.sequence))
                    if (
                        action
                        and action.status not in OPEN_ACTION
                        and _matches_receipt(
                            MineInstruction.model_validate_json(action.request_json),
                            tick.result,
                        )
                    ):
                        response["ack"] = _acknowledgement(tick.result)
            return response, []
        policy(session)
        lock_mining(session, device.org_id)
        session.expire_all()
        job = unfinished_mine(session, device.id)
        if not job:
            return {"active": False}, []
        state = MineRuntime.model_validate_json(job.runtime_json)
        if (device.org_id, device.owner_id, device.world_id, device.dimension) != (
            job.org_id,
            job.owner_id,
            job.world_id,
            job.dimension,
        ):
            _invalidate(session, job, "Turtle ownership or world changed")
            session.commit()
            return {
                "active": True,
                "job_id": job.id,
                "loader_side": state.loader_side,
                "loader_item": state.loader_item,
            }, []
        plan = _plan(job.kind, job.plan_json)
        progress_type = QuarryProgress if isinstance(plan, QuarryPlan) else MineProgress
        progress = progress_type.model_validate_json(job.progress_json)
        journal = _latest_action(session, job)
        result, instruction, observations = tick.result, None, []
        execute = False
        issued = (
            MineInstruction.model_validate_json(journal.request_json)
            if journal
            else None
        )
        if (
            journal
            and journal.status in OPEN_ACTION
            and _matches_receipt(issued, result)
            and (
                not result.unexecuted
                or (
                    result.status == "stopped"
                    and tick.journal_ok
                    and tick.journal_id == issued.journal_id
                    and _matches_receipt(issued, tick.receipt)
                    and (
                        result.unexecuted == "before_native"
                        or not journal.armed
                        or tick.quiescent_for == f"{job.protocol_id}:{journal.sequence}"
                    )
                )
            )
            and (
                journal.armed
                or (
                    journal.status == MineActionStatus.UNCERTAIN
                    and result.status == "stopped"
                )
            )
        ):
            observations = _settle(
                session, device, job, journal, state, plan, progress, result
            )
        outstanding = journal is not None and journal.status in OPEN_ACTION
        reconcile = None
        quiesce = None
        if outstanding:
            if journal.status == MineActionStatus.PENDING and (
                job.status != MineJobStatus.RUNNING
                or issued.expires_at_ms + 10_000 < time() * 1000
            ):
                _invalidate(session, job, "Outstanding action needs reconciliation")
            if (
                journal.status == MineActionStatus.UNCERTAIN
                and issued.journal_id is not None
                and issued.journal_id == tick.journal_id
            ):
                reconcile = {
                    **_acknowledgement(issued),
                    "previous": issued.previous.model_dump()
                    if issued.previous
                    else None,
                    "armed": journal.armed,
                }
            if journal.status == MineActionStatus.UNCERTAIN:
                quiesce = {"job_token": job.protocol_id, "sequence": journal.sequence}
        if (
            tick.stop_job == job.id
            and tick.stop_run == state.run_id
            and job.status == MineJobStatus.RUNNING
        ):
            _pause(job, "Stopped on the turtle; confirm Resume")
        if job.status == MineJobStatus.CANCELLING and not outstanding:
            job.status, job.reason = MineJobStatus.CANCELLED, "Cancelled"
        if job.status == MineJobStatus.RUNNING and (
            not outstanding
            or (not journal.armed and journal.status == MineActionStatus.PENDING)
        ):
            blocker = live_blocker(tick)
            if blocker or not executor_idle:
                _pause(job, blocker or "Another executor owns this turtle")
            elif _loader(tick) != (state.loader_side, state.loader_item):
                _pause(job, "Confirmed chunk loader or lock changed")
            elif tick.pose != state.pose:
                _pause(job, "Turtle pose changed; confirm Resume")
            elif tick.bound_job == job.id and tick.probe is None:
                if not outstanding:
                    instruction = _next_instruction(
                        session, job, state, plan, progress, tick, journal
                    )
                elif _matches_receipt(issued, tick.receipt) and (
                    tick.journal_id == issued.journal_id
                    and issued.expires_at_ms > time() * 1000
                ):
                    # This commit is the fence: after it, absence from disk
                    # can never establish that the native action didn't run.
                    journal.armed = execute = True
                    instruction = issued
        response = {
            "active": job.status == MineJobStatus.RUNNING or outstanding,
            "job_id": job.id if job.status not in FINISHED else None,
            "job_token": job.protocol_id if job.status not in FINISHED else None,
            "run_id": state.run_id,
            "loader_side": state.loader_side if job.status not in FINISHED else None,
            "loader_item": state.loader_item if job.status not in FINISHED else None,
            "action": instruction.model_dump(mode="json", exclude_none=True)
            | {"execute": execute}
            if instruction
            else None,
            "reconcile": reconcile,
            "quiesce": quiesce,
        }
        # Acknowledge a durable result using its own job/sequence, even if the
        # same transaction scheduled the next action.
        if (
            journal
            and result
            and journal.status not in OPEN_ACTION
            and _matches_receipt(issued, result)
        ):
            response["ack"] = _acknowledgement(result)
        job.runtime_json = state.model_dump_json()
        job.progress_json = progress.model_dump_json()
        if isinstance(progress, QuarryProgress):
            job.skipped = progress.cursor - job.mined + int(progress.excavated)
        else:
            job.mined = sum(cell.outcome == "mined" for cell in progress.resolved)
            job.skipped = len(progress.resolved) - job.mined
        session.commit()
        return response, observations
