"""Mine lifecycle and the durable, single-action turtle protocol."""

from functools import lru_cache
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
    CreateMine,
    MineCellProgress,
    MineInstruction,
    MinePlan,
    MinePoint,
    MinePose,
    MineProgress,
    MineTick,
)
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
from app.services.observations import store_observations
from app.services.telemetry_service import serialize
from app.services.terrain import AIR

FINISHED = (MineJobStatus.CANCELLED, MineJobStatus.COMPLETED)
OPEN_ACTION = (MineActionStatus.PENDING, MineActionStatus.UNCERTAIN)
PICKAXE = "minecraft:diamond_pickaxe"
ACTION_SECONDS = 5


class MineRuntime(BaseModel):
    pose: MinePose
    loader_side: Literal["left", "right"]
    loader_item: str
    observations: dict[str, str] = Field(
        default_factory=dict, max_length=MAX_SURVEY_CELLS
    )
    returning: Literal["service", "complete", "resume"] | None = None
    run_id: str | None = None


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
def _plan(plan_json: str) -> MinePlan:
    return MinePlan.model_validate_json(plan_json)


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
    if not tick.journal_ok:
        return "Turtle action journal unavailable"
    if not tick.available:
        return "Turtle is busy"
    if _loader(tick) is None:
        return "Equip a diamond pickaxe and a supported, locked chunk loader"
    return None


def summarize(job: MineJob) -> dict:
    return {
        "id": job.id,
        "computer_id": job.computer_id,
        "status": job.status.value,
        "reason": job.reason,
        "home": {"x": job.home_x, "y": job.home_y, "z": job.home_z},
        "total": job.target_total,
        "mined": job.mined,
        "skipped": job.skipped,
    }


def create_mine(
    session: Session, scope: Scope, data: CreateMine, tick: MineTick | None
):
    lock_mining(session, scope.user.org_id)
    scope = _refresh_scope(session, scope)
    device = require_mining_device(session, scope, data.computer_id)
    blocker = live_blocker(tick)
    if blocker:
        raise HTTPException(409, blocker)
    if tick.free_slots < 2 or (type(tick.fuel) is int and tick.fuel < 3):
        raise HTTPException(409, "Unload and refuel the turtle before confirming Mine")
    if tick.pose.cell() != data.expected_home.cell() or (
        (device.x, device.y, device.z, device.direction)
        != (*tick.pose.cell(), tick.pose.direction)
    ):
        raise HTTPException(409, "Turtle pose changed; confirm its new home")
    exploration = session.get(ExplorationJob, device.id)
    if exploration and exploration.status == "running":
        raise HTTPException(409, "Pause exploration before confirming Mine")
    if unfinished_mine(session, device.id):
        raise HTTPException(409, "Turtle already has an unfinished Mine")

    job = prepare_mine_job(
        session,
        scope,
        device.id,
        data.selection,
        data.expected_home,
        permitted_types=PERMITTED_TYPES,
    )
    requested = _plan(job.plan_json).target_cells
    job.target_total = len(requested)
    existing_jobs = session.exec(
        _open_jobs().filter_by(
            org_id=job.org_id, world_id=job.world_id, dimension=job.dimension
        )
    )
    for existing in existing_jobs:
        if not requested.isdisjoint(_plan(existing.plan_json).target_cells):
            raise HTTPException(409, "Mine selection overlaps an unfinished Mine")
    side, item = _loader(tick)
    job.runtime_json = MineRuntime(
        pose=tick.pose, loader_side=side, loader_item=item
    ).model_dump_json()
    job.reason = "Confirmed; press Resume to start"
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
    if job is None or (job.org_id, job.world_id, job.dimension) != (
        scope.user.org_id,
        scope.world_id,
        scope.dimension,
    ):
        raise HTTPException(404, "Mine job not found")
    device = require_mining_device(session, scope, job.computer_id)
    if job.owner_id != device.owner_id:
        raise HTTPException(409, "Mine turtle ownership changed")
    return job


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
        blocker = live_blocker(tick)
        if blocker:
            raise HTTPException(409, blocker)
        if outstanding:
            raise HTTPException(409, "Waiting to reconcile outstanding action")
        state = MineRuntime.model_validate_json(job.runtime_json)
        if _loader(tick) != (state.loader_side, state.loader_item):
            raise HTTPException(409, "Confirmed chunk loader or lock changed")
        home = job.home_x, job.home_y, job.home_z
        if tick.pose.cell() != home and home not in routes(
            tick.pose.cell(), state.observations, set()
        ):
            raise HTTPException(409, "No surveyed return route home from this pose")
        if tick.free_slots < 2 and tick.pose.cell() == home:
            raise HTTPException(409, "Unload inventory before resuming")
        if type(tick.fuel) is int and tick.fuel < 3 and tick.pose.cell() == home:
            raise HTTPException(409, "Refuel before resuming")
        state.pose = tick.pose
        # Recheck a real return route before resuming remote digs from a
        # previously paused position. This passage never digs or uses a shortcut
        # through blocks that have not already been observed as air.
        state.returning = "resume" if tick.pose.cell() != home else None
        state.run_id = uuid4().hex
        job.runtime_json = state.model_dump_json()
        job.status, job.reason = (
            MineJobStatus.RUNNING,
            "Checking live pose and return route",
        )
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


def _settle(session, device, job, journal, state, plan, progress, result):
    instruction = MineInstruction.model_validate_json(journal.request_json)
    named_target = instruction.target
    observations = []
    recorded = result.model_dump_json()
    if journal.status == MineActionStatus.UNCERTAIN and journal.result_json == recorded:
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
        if result.status == "stopped":
            _pause(job, "Turtle stopped before executing the action")
        elif instruction.kind == "dig" and result.status == "ok":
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
            instruction.kind == "inspect"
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
                                **named_target.model_dump(), name=result.observed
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
    current = state.pose.cell()
    home = job.home_x, job.home_y, job.home_z
    targets = plan.target_cells - {cell.cell() for cell in progress.resolved}
    if not targets:
        state.returning = "complete"
    # Exact scope for known device coordinates even when the owner is different.
    occupied = set(
        session.exec(
            select(Computer.x, Computer.y, Computer.z).where(
                Computer.org_id == job.org_id,
                Computer.world_id == job.world_id,
                Computer.dimension == job.dimension,
                Computer.id != job.computer_id,
            )
        )
    )
    # The held pose and the verified original home are traversable trail nodes.
    # Every translation still re-inspects its destination on the turtle.
    if len(state.observations) < MAX_SURVEY_CELLS or key(current) in state.observations:
        state.observations[key(current)] = "minecraft:air"
    outward = routes(current, state.observations, occupied)
    if home not in outward:
        _pause(job, "Verified return route home is obstructed")
        return None
    fuel = float("inf") if tick.fuel == "unlimited" else tick.fuel
    return_length, first = outward[home]
    if return_length > fuel:
        _pause(job, "Insufficient fuel for the return route")
        return None
    if not state.returning and (tick.free_slots < 2 or fuel < return_length + 3):
        state.returning = "service"
    expected_type = None
    if state.returning:
        if current == home:
            if state.returning == "complete":
                job.status, job.reason = (
                    MineJobStatus.COMPLETED,
                    "Mine complete at home",
                )
            elif state.returning == "resume" and tick.free_slots >= 2 and fuel >= 3:
                state.returning = None
                job.reason = "Return route verified at home; resuming Mine"
            else:
                job.status, job.reason = (
                    MineJobStatus.SERVICING,
                    "Unload and refuel at home, then Resume",
                )
            return None
        kind, target = "move", first
        job.reason = "Returning home through inspected air"
    else:
        step = choose_target(
            current,
            state.observations,
            occupied,
            outward,
            routes(home, state.observations, occupied),
            targets,
            fuel,
        )
        if step is None:
            _pause(
                job,
                f"No safe route to {len(targets)} remaining targets within survey bounds",
            )
            return None
        kind, target, expected_type = step.kind, step.target, step.block_type
        if kind == "dig" and not matches_mine_target(
            plan, target, expected_type, permitted_types=PERMITTED_TYPES
        ):
            _skip(
                progress,
                MinePoint(x=target[0], y=target[1], z=target[2]),
                "Air, changed block type, or protected block",
            )
            return None
        job.reason = f"{kind.capitalize()} at {target[0]}, {target[1]}, {target[2]}"
    point = MinePoint(x=target[0], y=target[1], z=target[2])
    heading = facing(current, target)
    if heading and heading != state.pose.direction:
        offset = (HEADINGS.index(heading) - HEADINGS.index(state.pose.direction)) % 4
        kind, point, expected_type = (
            "turn_left" if offset == 3 else "turn_right",
            None,
            None,
        )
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
    )
    session.add(
        MineAction(
            job_id=job.id,
            sequence=instruction.sequence,
            request_json=instruction.model_dump_json(),
        )
    )
    return instruction


def mine_tick(device: Computer, tick: MineTick, *, executor_idle: bool):
    with Session(get_engine()) as session:
        if not unfinished_mine(session, device.id):
            response = {"active": False}
            if tick.result:
                job = session.get(MineJob, tick.result.job_id)
                if job and job.computer_id == device.id and job.status in FINISHED:
                    action = session.get(MineAction, (job.id, tick.result.sequence))
                    if action and action.status not in OPEN_ACTION:
                        response["ack"] = {
                            "job_id": job.id,
                            "sequence": action.sequence,
                        }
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
        plan = _plan(job.plan_json)
        progress = MineProgress.model_validate_json(job.progress_json)
        journal = _latest_action(session, job)
        result, instruction, observations = tick.result, None, []
        if (
            journal
            and journal.status in OPEN_ACTION
            and result
            and (result.job_id, result.sequence) == (job.id, journal.sequence)
        ):
            observations = _settle(
                session, device, job, journal, state, plan, progress, result
            )
        outstanding = journal is not None and journal.status in OPEN_ACTION
        reconcile = None
        if outstanding:
            issued = MineInstruction.model_validate_json(journal.request_json)
            if (
                journal.status == MineActionStatus.PENDING
                and issued.expires_at_ms + 10_000 < time() * 1000
            ):
                _invalidate(session, job, "Action acknowledgement expired")
            if (
                journal.status == MineActionStatus.UNCERTAIN
                and issued.boot_id == tick.boot_id
            ):
                reconcile = {
                    "job_id": job.id,
                    "sequence": journal.sequence,
                    "boot_id": issued.boot_id,
                }
        if (
            tick.stop_job == job.id
            and tick.stop_run == state.run_id
            and job.status == MineJobStatus.RUNNING
        ):
            _pause(job, "Stopped on the turtle; confirm Resume")
        if job.status == MineJobStatus.CANCELLING and not outstanding:
            job.status, job.reason = MineJobStatus.CANCELLED, "Cancelled"
        if job.status == MineJobStatus.RUNNING and not outstanding:
            blocker = live_blocker(tick)
            if blocker or not executor_idle:
                _pause(job, blocker or "Another executor owns this turtle")
            elif _loader(tick) != (state.loader_side, state.loader_item):
                _pause(job, "Confirmed chunk loader or lock changed")
            elif tick.pose != state.pose:
                _pause(job, "Turtle pose changed; confirm Resume")
            elif tick.bound_job == job.id and tick.probe is None:
                instruction = _next_instruction(
                    session, job, state, plan, progress, tick, journal
                )
        response = {
            "active": job.status == MineJobStatus.RUNNING or outstanding,
            "job_id": job.id if job.status not in FINISHED else None,
            "run_id": state.run_id,
            "loader_side": state.loader_side if job.status not in FINISHED else None,
            "loader_item": state.loader_item if job.status not in FINISHED else None,
            "action": instruction.model_dump(mode="json", exclude_none=True)
            if instruction
            else None,
            "reconcile": reconcile,
        }
        # Acknowledge a durable result using its own job/sequence, even if the
        # same transaction scheduled the next action.
        if (
            journal
            and result
            and journal.status not in OPEN_ACTION
            and (result.job_id, result.sequence) == (job.id, journal.sequence)
        ):
            response["ack"] = {"job_id": job.id, "sequence": journal.sequence}
        job.runtime_json = state.model_dump_json()
        job.progress_json = progress.model_dump_json()
        job.mined = sum(cell.outcome == "mined" for cell in progress.resolved)
        job.skipped = len(progress.resolved) - job.mined
        session.commit()
        return response, observations
