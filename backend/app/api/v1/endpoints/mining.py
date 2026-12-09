"""Browser confirmation and lifecycle controls for server-owned Mine jobs."""

from fastapi import APIRouter, HTTPException, Query
from sqlmodel import Session

from app.core.database import get_engine
from app.core.rate_limits import rate_limits
from app.core.security import audit
from app.models.computers import Computer
from app.models.mining import MineJob
from app.schemas.job_name import RenameJob
from app.schemas.mining import CreateMine, MineControl, ResolveMineAction, SetMineDeposit
from app.schemas.mining_access import CreateMineWithAccess, MiningAccessPreview
from app.schemas.mining_prospecting import CreateProspecting
from app.schemas.mining_quarry import MAX_QUARRY_CELLS, CreateQuarry
from app.schemas.mining_search import SearchPage, SearchSelection
from app.services.access import RequestScope
from app.services.build_runtime import unfinished_build
from app.services.explorer_jobs import remove_job_placements
from app.services.mine_runtime import (
    FINISHED,
    abandon_uncertain_action,
    control_mine,
    create_mine,
    live_blocker,
    lock_mining,
    mine_recovery,
    preview_mine_access,
    preview_quarry_entry,
    require_mine_job,
    summarize,
    set_mine_deposit,
    target_bounds,
    target_region,
    unfinished_mine,
)
from app.services.mining import require_mining_device
from app.services.mine_planner import ORE_TYPES
from app.services.mining_search import search_page
from app.websockets.manager import computer_manager

router = APIRouter(prefix="/mining", tags=["mining"])


def _tick(computer_id):
    return (
        computer_manager.mining_snapshot(computer_id)
        if computer_manager.mining_executor_idle(computer_id)
        else None
    )


@router.get("/turtles")
async def turtles(scope: RequestScope):
    with Session(get_engine()) as session:
        rows = session.exec(
            scope.query(Computer).where(Computer.type == "turtle")
        ).all()
        result = []
        for row in rows:
            reason = None
            if row.owner_id != scope.user.id and scope.user.role not in (
                "owner",
                "admin",
            ):
                reason = "Turtle owner or organisation administrator required"
            elif not computer_manager.is_connected(row.id):
                reason = "Turtle is offline"
            elif not computer_manager.supports_mining(row.id):
                reason = "Update the turtle controller to enable Mine"
            elif unfinished_mine(session, row.id):
                reason = "Turtle already has an unfinished Mine"
            elif unfinished_build(session, row.id):
                reason = "Finish or cancel Build before mining"
            elif not computer_manager.mining_executor_idle(row.id):
                reason = "Turtle is busy"
            else:
                tick = _tick(row.id)
                reason = live_blocker(tick)
                if reason is None and (
                    tick.free_slots < 2 or (type(tick.fuel) is int and tick.fuel < 3)
                ):
                    reason = "Unload and refuel the turtle before confirming Mine"
            result.append(
                {"computer_id": row.id, "ready": reason is None, "reason": reason}
            )
        return result


@router.get("/jobs")
def jobs(scope: RequestScope):
    with Session(get_engine()) as session:
        return [
            summarize(job)
            for job in session.exec(
                scope.query(MineJob).where(MineJob.deleted.is_(False)).order_by(MineJob.id.desc())
            )
        ]


def visible_mine_job(session, scope, job_id):
    job = session.exec(
        scope.query(MineJob).where(MineJob.id == job_id, MineJob.deleted.is_(False))
    ).first()
    if job is None:
        raise HTTPException(404, "Mine job not found")
    return job


@router.get("/jobs/{job_id}/region")
def job_region(job_id: int, scope: RequestScope):
    with Session(get_engine()) as session:
        return target_region(visible_mine_job(session, scope, job_id))


@router.get("/jobs/{job_id}/bounds")
def job_bounds(job_id: int, scope: RequestScope):
    with Session(get_engine()) as session:
        return target_bounds(visible_mine_job(session, scope, job_id))


@router.patch("/jobs/{job_id}")
def rename_job(job_id: int, data: RenameJob, scope: RequestScope):
    rate_limits.consume(("mine-rename", scope.user.id), 30, burst=8)
    with Session(get_engine()) as session:
        lock_mining(session, scope.user.org_id)
        job = require_mine_job(session, scope, job_id)
        job.name = data.name
        result = summarize(job)
        audit(session, "mine_renamed", scope.user, job_id)
        return result


@router.delete("/jobs/{job_id}", status_code=204)
def delete_job(job_id: int, scope: RequestScope):
    rate_limits.consume(("mine-delete", scope.user.id), 30, burst=8)
    with Session(get_engine()) as session:
        lock_mining(session, scope.user.org_id)
        job = require_mine_job(session, scope, job_id)
        if job.status not in FINISHED:
            raise HTTPException(409, "Finish or cancel Mine before deleting this job")
        job.deleted = True
        remove_job_placements(session, "mining", [job.id])
        audit(session, "mine_deleted", scope.user, job_id)


@router.post("/search")
def search(
    data: SearchSelection,
    scope: RequestScope,
    page: int = Query(0, ge=0, lt=MAX_QUARRY_CELLS),
    revision: str | None = Query(None, pattern=r"^[0-9a-f]{64}$"),
) -> SearchPage:
    rate_limits.consume(("mine-search", scope.user.id), 60, burst=8)
    unsupported = set(data.ore_types) - ORE_TYPES
    if unsupported:
        raise HTTPException(422, f"Unsupported Search ore: {min(unsupported)}")
    with Session(get_engine()) as session:
        return search_page(session, scope, data, page, revision)


@router.post("/jobs")
async def confirm(data: CreateMineWithAccess, scope: RequestScope):
    return await _confirm(data, scope)


@router.post("/quarry/jobs")
async def confirm_quarry(data: CreateQuarry, scope: RequestScope):
    return await _confirm(data, scope)


@router.post("/prospecting/jobs")
async def confirm_prospecting(data: CreateProspecting, scope: RequestScope):
    """Authorize a bounded live ore search, not preselected map targets."""
    return await _confirm(data, scope)


@router.post("/quarry/entry")
async def quarry_entry(data: CreateQuarry, scope: RequestScope):
    rate_limits.consume(("quarry-entry-preview", scope.user.id), 30, burst=6)
    with Session(get_engine()) as session:
        tick = await _probe_assignment(session, scope, data.computer_id)
        return preview_quarry_entry(session, scope, data, tick)


async def _confirm(data: CreateMine | CreateQuarry | CreateProspecting, scope: RequestScope):
    rate_limits.consume(("mine-confirm", scope.user.id), 20, burst=5)
    with Session(get_engine()) as session:
        tick = await _probe_assignment(session, scope, data.computer_id)
        return create_mine(session, scope, data, tick)


@router.post("/access-preview", response_model=MiningAccessPreview)
async def access_preview(data: CreateMine, scope: RequestScope):
    """Estimate round-trip translations and exact host digs from map observations.

    Each alternative estimates up to one target by air and one additional
    target via a proposed corridor. Live checks can change reachability.
    """
    rate_limits.consume(("mine-access-preview", scope.user.id), 30, burst=6)
    with Session(get_engine()) as session:
        tick = await _probe_assignment(session, scope, data.computer_id)
        return preview_mine_access(session, scope, data, tick)


async def _probe_assignment(session, scope, computer_id):
    require_mining_device(session, scope, computer_id)
    tick = await computer_manager.probe_mining(computer_id)
    if not computer_manager.mining_executor_idle(computer_id):
        raise HTTPException(409, "Turtle is busy")
    session.expire_all()
    return tick


@router.post("/jobs/{job_id}/control")
async def control(job_id: int, data: MineControl, scope: RequestScope):
    rate_limits.consume(("mine-control", scope.user.id), 60, burst=8)
    with Session(get_engine()) as session:
        job = require_mine_job(session, scope, job_id)
        tick = None
        if data.action == "resume" and job.status in ("paused", "servicing"):
            tick = await computer_manager.probe_mining(job.computer_id)
            if not computer_manager.mining_executor_idle(job.computer_id):
                raise HTTPException(409, "Turtle is busy")
            session.expire_all()
        return control_mine(session, scope, job_id, data.action, tick)


@router.get("/jobs/{job_id}/reconcile")
def recovery(job_id: int, scope: RequestScope):
    with Session(get_engine()) as session:
        return mine_recovery(session, scope, job_id)


@router.post("/jobs/{job_id}/deposit")
async def deposit(job_id: int, data: SetMineDeposit, scope: RequestScope):
    rate_limits.consume(("mine-deposit", scope.user.id), 20, burst=4)
    with Session(get_engine()) as session:
        job = require_mine_job(session, scope, job_id)
        if job.status not in ("paused", "servicing"):
            raise HTTPException(409, "Pause Mine before editing the deposit")
        tick = await _probe_assignment(session, scope, job.computer_id)
        return set_mine_deposit(session, scope, job_id, data.deposit_point, tick)


@router.post("/jobs/{job_id}/reconcile")
async def resolve(job_id: int, data: ResolveMineAction, scope: RequestScope):
    rate_limits.consume(("mine-resolve", scope.user.id), 20, burst=4)
    with Session(get_engine()) as session:
        job = require_mine_job(session, scope, job_id)
        tick = await _probe_assignment(session, scope, job.computer_id)
        return abandon_uncertain_action(session, scope, job_id, data, tick)
