"""Browser Build confirmation, plans, progress and controls."""
from fastapi import APIRouter, HTTPException
from sqlmodel import Session

from app.core.database import get_engine
from app.core.rate_limits import rate_limits
from app.core.security import audit
from app.models.building import BuildJob
from app.schemas.building import BUILD_TYPES, BuildPlan, CreateBuild
from app.schemas.job_name import RenameJob
from app.schemas.mining import MineControl
from app.services.access import RequestScope
from app.services.build_runtime import FINISHED, control_build, create_build, require_build, summarize
from app.services.explorer_jobs import remove_job_placements
from app.services.mining import require_mining_device
from app.services.mine_runtime import lock_mining
from app.websockets.manager import computer_manager

router = APIRouter(prefix="/building", tags=["building"])


@router.get("/materials")
def materials(scope: RequestScope):
    return sorted(BUILD_TYPES)


@router.get("/jobs")
def jobs(scope: RequestScope):
    with Session(get_engine()) as session:
        return [summarize(job) for job in session.exec(
            scope.query(BuildJob).where(BuildJob.deleted.is_(False)).order_by(BuildJob.id.desc()))]


@router.get("/jobs/{job_id}/plan")
def plan(job_id: int, scope: RequestScope):
    with Session(get_engine()) as session:
        job = session.exec(
            scope.query(BuildJob).where(BuildJob.id == job_id, BuildJob.deleted.is_(False))
        ).first()
        if job is None:
            raise HTTPException(404, "Build job not found")
        return BuildPlan.model_validate_json(job.plan_json)


@router.patch("/jobs/{job_id}")
def rename_job(job_id: int, data: RenameJob, scope: RequestScope):
    rate_limits.consume(("build-rename", scope.user.id), 30, burst=8)
    with Session(get_engine()) as session:
        lock_mining(session, scope.user.org_id)
        job = require_build(session, scope, job_id)
        job.name = data.name
        result = summarize(job)
        audit(session, "build_renamed", scope.user, job_id)
        return result


@router.delete("/jobs/{job_id}", status_code=204)
def delete_job(job_id: int, scope: RequestScope):
    rate_limits.consume(("build-delete", scope.user.id), 30, burst=8)
    with Session(get_engine()) as session:
        lock_mining(session, scope.user.org_id)
        job = require_build(session, scope, job_id)
        if job.status not in FINISHED:
            raise HTTPException(409, "Finish or cancel Build before deleting this job")
        job.deleted = True
        remove_job_placements(session, "build", [job.id])
        audit(session, "build_deleted", scope.user, job_id)


@router.post("/jobs")
async def confirm(data: CreateBuild, scope: RequestScope):
    rate_limits.consume(("build-confirm", scope.user.id), 20, burst=5)
    with Session(get_engine()) as session:
        require_mining_device(session, scope, data.computer_id)
        tick = await computer_manager.building.probe(data.computer_id)
        session.expire_all()
        return create_build(session, scope, data, tick,
                            executor_idle=computer_manager.mining_executor_idle(data.computer_id))


@router.post("/jobs/{job_id}/control")
async def control(job_id: int, data: MineControl, scope: RequestScope):
    rate_limits.consume(("build-control", scope.user.id), 60, burst=8)
    with Session(get_engine()) as session:
        job = require_build(session, scope, job_id)
        computer_id = job.computer_id
        tick = await computer_manager.building.probe(computer_id) if data.action == "resume" else None
        session.expire_all()
        return control_build(session, scope, job_id, data.action, tick,
                             executor_idle=computer_manager.mining_executor_idle(computer_id))
