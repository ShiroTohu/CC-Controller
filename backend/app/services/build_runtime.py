"""Scoped builds: checked air-only travel and durable two-phase placement.

Prepared actions never execute until their exact on-disk receipt is acknowledged.
An armed action is never retransmitted. Lost outcomes require fencing/recovery,
not another placement. The journal identity is independent of the Mine journal.
"""
from time import time
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from app.core.database import get_engine
from app.models.auth import User
from app.models.building import BuildAction, BuildJob
from app.models.computers import Computer
from app.models.exploration import ExplorationJob
from app.models.mining import MineJob
from app.schemas.block import BlockCreate
from app.schemas.building import BuildInstruction, BuildPlan, CreateBuild
from app.schemas.mining import MinePose
from app.services.mine_planner import HEADINGS, MAX_SURVEY_CELLS, choose_target, facing, key, routes
from app.services.mine_runtime import (
    _acknowledgement, _expected_result, _matches_receipt, _occupied,
    _refresh_scope, _plan, _home, _reserved_corridor, _corridor_intersects,
    lock_mining, unfinished_mine,
)
from app.services.access import get_scope
from app.services.mining import require_mining_device
from app.services.mining_access import observed_near_home
from app.services.observations import store_observations
from app.services.telemetry_service import serialize
from app.services.terrain import AIR

FINISHED = ("cancelled", "completed")
OPEN = ("pending", "uncertain")


class BuildRuntime(BaseModel):
    pose: MinePose
    home: tuple[int, int, int]
    run_id: str
    observations: dict[str, str] = Field(default_factory=dict, max_length=MAX_SURVEY_CELLS)
    resolved: set[int] = Field(default_factory=set, max_length=256)
    deferred: set[int] = Field(default_factory=set, max_length=256)


def unfinished_build(session, computer_id):
    return session.exec(select(BuildJob).where(
        BuildJob.computer_id == computer_id, BuildJob.status.not_in(FINISHED)
    )).first()


def build_reservations(session, org_id, world_id, dimension):
    for job in session.exec(select(BuildJob).where(
            BuildJob.org_id == org_id,
            BuildJob.world_id == world_id,
            BuildJob.dimension == dimension,
            BuildJob.status.not_in(FINISHED))):
        yield frozenset(
            block.cell() for block in BuildPlan.model_validate_json(job.plan_json).blocks
        ) | {BuildRuntime.model_validate_json(job.runtime_json).home}


def latest_action(session, job):
    return session.exec(select(BuildAction).where(BuildAction.job_id == job.id)
                        .order_by(BuildAction.sequence.desc()).limit(1)).first()


def summarize(job):
    result = {name: getattr(job, name) for name in
              ("id", "computer_id", "status", "reason", "placed", "total")}
    if job.name is not None:
        result["name"] = job.name
    return result


def require_build(session, scope, job_id):
    job = session.get(BuildJob, job_id)
    if job is None or job.deleted or (job.org_id, job.world_id, job.dimension) != (
            scope.user.org_id, scope.world_id, scope.dimension):
        raise HTTPException(404, "Build job not found")
    device = require_mining_device(session, scope, job.computer_id)
    if device.owner_id != job.owner_id:
        raise HTTPException(409, "Build turtle ownership changed")
    return job


def _pause(job, reason):
    if job.status != "cancelling":
        job.status = "paused"
    job.reason = reason[:256]


def _invalidate(session, job, reason):
    action = latest_action(session, job)
    if action and action.status in OPEN:
        action.status = "uncertain"
    _pause(job, reason)


def recover_builds(engine):
    with Session(engine) as session:
        for job in session.exec(select(BuildJob).where(BuildJob.status.not_in(FINISHED))):
            if job.status == "running" or (
                    (action := latest_action(session, job)) and action.status in OPEN):
                _invalidate(session, job, "Server restarted; confirm Resume")
        session.commit()


def reset_build_connection(computer_id, org_id):
    if org_id is None:
        return
    with Session(get_engine()) as session:
        lock_mining(session, org_id)
        job = unfinished_build(session, computer_id)
        if job:
            _invalidate(session, job, "Connection changed; confirm Resume after reconciliation")
        session.commit()


def pause_build_for_manual(computer_id, org_id):
    """Integration guard: pause first; manual may proceed only after settlement."""
    with Session(get_engine()) as session:
        lock_mining(session, org_id)
        job = unfinished_build(session, computer_id)
        if not job:
            return
        _pause(job, "Paused for manual control")
        action = latest_action(session, job)
        session.commit()
        if action and action.status in OPEN:
            raise HTTPException(409, "Build paused; wait for its outstanding action to settle")


def blocker(tick):
    if tick is None or tick.build_protocol != 1 or tick.journal_protocol != 2:
        return "Update the connected turtle controller to enable durable Build"
    if not tick.journal_ok or not tick.journal_id:
        return "Build action journal is unavailable"
    if not tick.available:
        return "Turtle is busy"
    return None


def _exclusive(session, device):
    if unfinished_mine(session, device.id):
        raise HTTPException(409, "Finish or cancel Mine before building")
    exploration = session.get(ExplorationJob, device.id)
    if exploration and exploration.status == "running":
        raise HTTPException(409, "Pause exploration before building")


def create_build(session, scope, data: CreateBuild, tick, *, executor_idle):
    lock_mining(session, scope.user.org_id)
    scope = _refresh_scope(session, scope)
    device = require_mining_device(session, scope, data.computer_id)
    duplicate = session.exec(select(BuildJob).where(
        BuildJob.protocol_id == data.request_id
    )).first()
    plan = BuildPlan(blocks=data.blocks)
    if duplicate:
        if (duplicate.confirmed_by_id != scope.user.id
                or duplicate.computer_id != device.id
                or duplicate.plan_json != plan.model_dump_json()
                or (duplicate.org_id, duplicate.world_id, duplicate.dimension) !=
                (scope.user.org_id, scope.world_id, scope.dimension)):
            raise HTTPException(409, "Build request identity was already used")
        if duplicate.deleted:
            raise HTTPException(409, "This Build was deleted; confirm a new draft instead")
        return summarize(duplicate)
    _exclusive(session, device)
    if unfinished_build(session, device.id):
        raise HTTPException(409, "Turtle already has an unfinished Build")
    reason = blocker(tick)
    if reason or not executor_idle:
        raise HTTPException(409, reason or "Another executor owns this turtle")
    if tick.pose.cell() != data.expected_home.cell() or (
            device.x, device.y, device.z, device.direction) != (
            *tick.pose.cell(), tick.pose.direction):
        raise HTTPException(409, "Turtle pose changed; confirm again")
    occupied = _occupied(session, device.org_id, device.world_id, device.dimension, device.id)
    if any(block.cell() in occupied or block.cell() == tick.pose.cell() for block in plan.blocks):
        raise HTTPException(409, "Build overlaps a device or reserved home")
    # Other build plans reserve both target cells and their original home.
    cells = {block.cell() for block in plan.blocks} | {tick.pose.cell()}
    for mine in session.exec(select(MineJob).where(
            MineJob.org_id == device.org_id, MineJob.world_id == device.world_id,
            MineJob.dimension == device.dimension, MineJob.status.not_in(FINISHED))):
        if (
            _corridor_intersects(frozenset(cells), _plan(mine.kind, mine.plan_json))
            or cells & _reserved_corridor(mine)
            or _home(mine) in cells
        ):
            raise HTTPException(409, "Build overlaps an unfinished Mine reservation")
    for reserved in build_reservations(session, device.org_id, device.world_id, device.dimension):
        if cells & reserved:
            raise HTTPException(409, "Build overlaps an unfinished Build reservation")
    observed = observed_near_home(session, scope, tick.pose.cell())
    nearby = sorted(observed, key=lambda cell: (
        sum(abs(a - b) for a, b in zip(cell, tick.pose.cell())), cell))
    job = BuildJob(
        protocol_id=data.request_id, computer_id=device.id, owner_id=device.owner_id,
        confirmed_by_id=scope.user.id, org_id=device.org_id, world_id=scope.world_id,
        dimension=scope.dimension, plan_json=plan.model_dump_json(), total=len(plan.blocks),
        name=data.name,
        runtime_json=BuildRuntime(
            pose=tick.pose, home=tick.pose.cell(), run_id=uuid4().hex,
            observations={key(cell): observed[cell] for cell in nearby[:MAX_SURVEY_CELLS - 1]},
        ).model_dump_json(),
    )
    session.add(job)
    session.commit()
    return summarize(job)


def control_build(session, scope, job_id, action, tick, *, executor_idle):
    lock_mining(session, scope.user.org_id)
    scope = _refresh_scope(session, scope)
    job = require_build(session, scope, job_id)
    if job.status in FINISHED:
        return summarize(job)
    latest = latest_action(session, job)
    outstanding = latest and latest.status in OPEN
    if action == "cancel":
        job.status = "cancelling" if outstanding else "cancelled"
        job.reason = "Cancelling; fencing outstanding action" if outstanding else "Cancelled"
    elif action == "pause":
        _pause(job, "Paused by operator")
    elif job.status != "running":
        if outstanding or job.status == "cancelling":
            raise HTTPException(409, "Outstanding Build outcome must settle before Resume")
        _exclusive(session, session.get(Computer, job.computer_id))
        reason = blocker(tick)
        if reason or not executor_idle:
            raise HTTPException(409, reason or "Another executor owns this turtle")
        state = BuildRuntime.model_validate_json(job.runtime_json)
        state.pose, state.run_id = tick.pose, uuid4().hex
        state.deferred.clear()
        # Changed terrain gets a fresh inspection on explicit Resume, never a
        # blind retry. Resolved placements remain terminal.
        for i, block in enumerate(BuildPlan.model_validate_json(job.plan_json).blocks):
            if i not in state.resolved:
                state.observations.pop(key(block.cell()), None)
        state.observations[key(tick.pose.cell())] = "minecraft:air"
        job.runtime_json = state.model_dump_json()
        job.status, job.reason = "running", "Resuming checked Build"
    session.commit()
    return summarize(job)


def _next(session, job, state, plan, tick, last):
    current = state.pose.cell()
    occupied = _occupied(session, job.org_id, job.world_id, job.dimension, job.computer_id)
    state.observations[key(current)] = "minecraft:air"
    outward = routes(current, state.observations, occupied)
    homeward = routes(state.home, state.observations, occupied)
    fuel = float("inf") if tick.fuel == "unlimited" else tick.fuel
    remaining = {i: block for i, block in enumerate(plan.blocks) if i not in state.resolved}
    if not remaining:
        job.status, job.reason = "completed", "Build complete"
        return None
    inventory = {item.name for item in tick.inventory.values()}
    feasible = {block.cell(): block for i, block in remaining.items()
                if i not in state.deferred
                if block.block_type in inventory
                and block.cell() not in occupied
                and state.observations.get(key(block.cell()), "minecraft:air") in AIR}
    if not feasible:
        _pause(job, "Waiting for supplies; refill and Resume" if any(
            block.block_type not in inventory for block in remaining.values()
        ) else "Remaining positions are occupied or placement blocked; inspect and Resume")
        return None
    # Routing hints are not permission to move: every native move inspects air.
    step = choose_target(current, state.observations, occupied, outward,
                         homeward, set(feasible), fuel)
    if step is None:
        _pause(job, "No safe air route to remaining supplied blocks, or insufficient fuel")
        return None
    kind, target = step.kind, step.target
    block_type = None
    if kind == "dig":
        # choose_target's face selection is reusable; Build never emits dig.
        kind, block_type = "place", feasible[target].block_type
        after = {**state.observations, key(target): block_type}
        if state.home not in routes(current, after, occupied):
            _pause(job, "Placement would seal the known route home; edit/cancel this plan")
            return None
    heading = facing(current, target)
    point = {"x": target[0], "y": target[1], "z": target[2]}
    if heading and heading != state.pose.direction:
        offset = (HEADINGS.index(heading) - HEADINGS.index(state.pose.direction)) % 4
        kind, point, block_type = "turn_left" if offset == 3 else "turn_right", None, None
    instruction = BuildInstruction(
        job_id=job.id, job_token=job.protocol_id, action_token=uuid4().hex,
        sequence=last.sequence + 1 if last else 1, journal_id=tick.journal_id,
        previous=tick.receipt, kind=kind, expected=state.pose, target=point,
        block_type=block_type, expires_at_ms=int((time() + 5) * 1000),
        boot_id=tick.boot_id, run_id=state.run_id,
    )
    session.add(BuildAction(job_id=job.id, sequence=instruction.sequence,
                            request_json=instruction.model_dump_json()))
    job.reason = f"{kind.capitalize()} {target}"
    return instruction


def build_tick(device, tick, *, executor_idle):
    with Session(get_engine()) as session:
        lock_mining(session, device.org_id)
        device = session.get(Computer, device.id)
        if device is None:
            return {"active": False}, []
        job = unfinished_build(session, device.id)
        result = tick.result
        if not job:
            response = {"active": False}
            if result:
                old = session.get(BuildJob, result.job_id)
                journal = session.get(BuildAction, (result.job_id, result.sequence))
                if (old and old.computer_id == device.id and journal
                        and journal.status not in OPEN and _matches_receipt(
                            BuildInstruction.model_validate_json(journal.request_json), result)):
                    response["ack"] = _acknowledgement(result)
            return response, []
        state = BuildRuntime.model_validate_json(job.runtime_json)
        plan = BuildPlan.model_validate_json(job.plan_json)
        journal = latest_action(session, job)
        issued = BuildInstruction.model_validate_json(journal.request_json) if journal else None
        observations = []
        scope_valid = (job.org_id, job.owner_id, job.world_id, job.dimension) == (
            device.org_id, device.owner_id, device.world_id, device.dimension)
        if not scope_valid:
            _invalidate(session, job, "Turtle ownership or scope changed")
        actor = session.get(User, job.confirmed_by_id)
        owner = session.get(User, job.owner_id)
        authority = bool(actor and actor.enabled and actor.org_id == job.org_id
                         and owner and owner.enabled and owner.org_id == job.org_id)
        if authority:
            try:
                require_mining_device(session, get_scope(
                    session, actor, job.world_id, job.dimension), job.computer_id)
            except HTTPException:
                authority = False
        if not authority:
            _invalidate(session, job, "Build authority changed")
        if (scope_valid and journal and journal.status in OPEN and _matches_receipt(issued, result)
                and (journal.armed or result.status == "stopped")
                and (not result.unexecuted or (
                    result.status == "stopped" and tick.journal_ok
                    and tick.journal_id == issued.journal_id
                    and _matches_receipt(issued, tick.receipt)
                    and (result.unexecuted == "before_native" or not journal.armed
                         or tick.quiescent_for == f"{job.protocol_id}:{journal.sequence}")))):
            journal.result_json = result.model_dump_json()
            if result.status == "uncertain" or _expected_result(issued, result) != result.pose:
                journal.status = "uncertain"
                _pause(job, "Build outcome uncertain; never replay. Cancel after checking the world")
            else:
                journal.status = "succeeded" if result.status == "ok" else "failed"
                state.pose = result.pose
                if issued.target and result.observed:
                    state.observations[key(issued.target.cell())] = (
                        "hazard" if result.hazard else result.observed)
                    # Only trusted coordinates from the issued action, not arbitrary tick data.
                    try:
                        with session.begin_nested():
                            observations = [serialize(row) for row in store_observations(
                                session, device, [BlockCreate(
                                    **issued.target.model_dump(), name=result.observed,
                                    state=result.observed_state)], skip_occupied=True)]
                    except HTTPException as error:
                        _pause(job, str(error.detail))
                if issued.kind == "place":
                    if (result.status == "ok" and result.observed == issued.block_type
                            and not result.hazard):
                        state.resolved.update(i for i, block in enumerate(plan.blocks)
                                              if block.cell() == issued.target.cell())
                    elif result.status == "blocked":
                        # A slot can empty between readiness and execution.
                        # Defer that cell for this run and build everything
                        # else feasible before asking for supplies/intervention.
                        state.deferred.update(i for i, block in enumerate(plan.blocks)
                                              if block.cell() == issued.target.cell())
                    else:
                        _pause(job, "Placement blocked or material changed; inspect and Resume")
                elif result.status != "ok":
                    _pause(job, "Checked action stopped or route blocked; confirm Resume")
        outstanding = journal is not None and journal.status in OPEN
        instruction, execute, reconcile, quiesce = None, False, None, None
        if outstanding and (job.status != "running"
                            or issued.expires_at_ms < time() * 1000):
            journal.status = "uncertain"
            _pause(job, "Outstanding action needs reconciliation; no replay")
            quiesce = {"job_token": job.protocol_id, "sequence": journal.sequence}
            if tick.journal_id == issued.journal_id:
                reconcile = {**_acknowledgement(issued), "armed": journal.armed,
                             "previous": issued.previous.model_dump() if issued.previous else None}
            if job.status == "cancelling" and tick.quiescent_for == (
                    f"{job.protocol_id}:{journal.sequence}") and (
                    tick.available and tick.journal_ok and executor_idle):
                # An explicit Cancel may abandon an unknown result, but only
                # after the disk fence proves no delayed execute can run.
                journal.status = "failed"
                job.status, job.reason = "cancelled", "Cancelled; outstanding outcome may be unknown"
                outstanding = False
        if tick.stop_job == job.id and tick.stop_run == state.run_id:
            _pause(job, "Stopped on turtle; confirm Resume")
        if job.status == "cancelling" and not outstanding:
            job.status, job.reason = "cancelled", "Cancelled"
        if job.status == "running" and (not outstanding or (
                not journal.armed and journal.status == "pending")):
            reason = blocker(tick)
            try:
                _exclusive(session, device)
            except HTTPException as error:
                reason = str(error.detail)
            if reason or not executor_idle or tick.pose != state.pose:
                _pause(job, reason or "Turtle pose or executor changed; confirm Resume")
            elif tick.bound_job == job.id and tick.probe is None:
                if not outstanding:
                    instruction = _next(session, job, state, plan, tick, journal)
                elif _matches_receipt(issued, tick.receipt) and (
                        tick.journal_id == issued.journal_id and issued.expires_at_ms > time() * 1000):
                    journal.armed, execute, instruction = True, True, issued
        job.placed = len(state.resolved)
        job.runtime_json = state.model_dump_json()
        response = {
            "active": job.status == "running" or outstanding,
            "job_id": job.id if job.status not in FINISHED else None,
            "job_token": job.protocol_id if job.status not in FINISHED else None,
            "run_id": state.run_id,
            # The shared journal accepts a synthetic reservation for Build;
            # it does not reserve/equip a mining tool in build mode.
            "loader_side": "left", "loader_item": "controller:build",
            "action": instruction.model_dump(mode="json", exclude_none=True) | {
                "execute": execute} if instruction else None,
            "reconcile": reconcile, "quiesce": quiesce,
        }
        if journal and journal.status not in OPEN and _matches_receipt(issued, result):
            response["ack"] = _acknowledgement(result)
        session.commit()
        return response, observations
