"""Device-scoped planning RPC. Never accepts executable code or arbitrary actions."""

from contextlib import ExitStack

from fastapi import APIRouter, HTTPException, Request
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select, update
from starlette.concurrency import run_in_threadpool
from app.core.database import SessionDep, get_engine
from app.core.security import CurrentUser, audit, policy, require_admin
from app.models.auth import ServerPolicy
from app.models.computers import Computer
from app.models.exploration import (
    ExplorationJob,
    ExplorationRegion,
    PathfindingAssignment,
    PathfindingJob,
)
from app.schemas.exploration import ExplorationRequest, GeoScanBatch
from app.schemas.exploration_region import (
    CreatePathfindingJob,
    ExplorationBounds,
    ExplorationLimits,
    FillExplorationGap,
    PathfindingJobResponse,
    SetExplorationRegion,
    SetPathfindingAssignment,
    SplitPathfindingCube,
    UpdatePathfindingJob,
)
from app.schemas.program import ComputerSelection
from app.services.access import RequestScope
from app.services.build_runtime import unfinished_build
from app.services.mine_runtime import lock_mining, unfinished_mine
from app.services.pathfinding_jobs import (
    STOPPED,
    assigned_job,
    can_edit,
    delete_job,
    job_region,
    legacy_job,
    require_inactive,
    require_job,
    responses,
    set_job_survey,
)
from app.services.server_exploration import control, upload_geoscan, device_lock
from app.services.telemetry_service import append_log
from app.websockets.computer import update_computer
from app.websockets.events import client_events
from app.services.exploration_region import fill_gap, load_region, serialize_region
from app.services.exploration_planner import WorldMap, PlanningLimit
from app.core.config import get_settings
from app.core.rate_limits import rate_limits
from app.websockets.manager import computer_manager

router = APIRouter(tags=["exploration"])


def region_turtle(session, scope, computer_id, *, edit=False):
    computer = session.exec(scope.query(Computer).where(Computer.id == computer_id)).first()
    if computer is None:
        raise HTTPException(404, "Turtle not found")
    if computer.type != "turtle":
        raise HTTPException(409, "Select a turtle")
    if edit and computer.owner_id != scope.user.id and not scope.org.share_control:
        raise HTTPException(403, "Turtle control is not shared")
    return computer


@router.get("/exploration/settings", response_model=ExplorationLimits)
def exploration_settings(user: CurrentUser, session: SessionDep):
    require_admin(user, server=True)
    return policy(session)


@router.put("/exploration/settings", response_model=ExplorationLimits)
def set_exploration_settings(
    data: ExplorationLimits, user: CurrentUser, session: SessionDep
):
    require_admin(user, server=True)
    row = policy(session)
    session.exec(
        update(ServerPolicy).where(ServerPolicy.id == row.id).values(**data.model_dump())
    )
    audit(session, "exploration_limits_updated", user)
    return data


@router.get("/exploration/jobs", response_model=list[PathfindingJobResponse])
def list_pathfinding_jobs(scope: RequestScope):
    with Session(get_engine()) as session:
        jobs = session.exec(scope.query(PathfindingJob).order_by(PathfindingJob.id)).all()
        return responses(session, scope, jobs)


@router.post("/exploration/jobs", response_model=PathfindingJobResponse, status_code=201)
def create_pathfinding_job(data: CreatePathfindingJob, scope: RequestScope):
    rate_limits.consume(("pathfinding-job", scope.user.id), 60, burst=10)
    with Session(get_engine()) as session:
        job = PathfindingJob(
            name=data.name,
            region_json=serialize_region(session, data.region),
            survey_mode=data.survey_mode,
            use_geo_scanner=data.use_geo_scanner,
            **scope.owned(),
        )
        session.add(job)
        session.flush()
        result = responses(session, scope, [job])[0]
        session.commit()
        return result


@router.patch("/exploration/jobs/{job_id}", response_model=PathfindingJobResponse)
def update_pathfinding_job(job_id: int, data: UpdatePathfindingJob, scope: RequestScope):
    rate_limits.consume(("pathfinding-job", scope.user.id), 60, burst=10)
    with Session(get_engine()) as session:
        lock_mining(session, scope.org.id)
        job = require_job(session, scope, job_id, edit=True)
        fields = data.model_fields_set
        if {"region", "survey_mode", "use_geo_scanner"} & fields:
            require_inactive(session, job.id)
        region_json = (
            serialize_region(session, data.region) if "region" in fields
            else job.region_json
        )
        survey_mode = data.survey_mode if "survey_mode" in fields else job.survey_mode
        set_job_survey(session, job, region_json, survey_mode)
        if "use_geo_scanner" in fields:
            job.use_geo_scanner = data.use_geo_scanner
        if "name" in fields:
            job.name = data.name
        session.add(job)
        result = responses(session, scope, [job])[0]
        session.commit()
        return result


@router.post(
    "/exploration/jobs/{job_id}/split-cube",
    response_model=PathfindingJobResponse,
    status_code=201,
)
def split_pathfinding_cube(job_id: int, data: SplitPathfindingCube, scope: RequestScope):
    rate_limits.consume(("pathfinding-job", scope.user.id), 60, burst=10)
    with Session(get_engine()) as session:
        lock_mining(session, scope.org.id)
        source = require_job(session, scope, job_id, edit=True)
        require_inactive(session, job_id)
        region = job_region(source)
        boxes = region.boxes if isinstance(region, ExplorationBounds) else ()
        if boxes != data.expected_boxes:
            raise HTTPException(409, "Applied cubes changed. Review the bounds before splitting.")
        new_region = serialize_region(session, ExplorationBounds(boxes=(data.cube,)))
        if isinstance(region, ExplorationBounds) and data.cube in boxes:
            index = boxes.index(data.cube)
            remaining = boxes[:index] + boxes[index + 1 :]
            # Removing a cube does not revalidate unchanged bounds against a newer admin limit.
            remainder = ExplorationBounds(boxes=remaining, mesh=region.mesh) if remaining else region.mesh
            region_json = remainder.model_dump_json(exclude_none=True) if remainder else None
            set_job_survey(session, source, region_json, source.survey_mode)
        suffix = " — cube"
        job = PathfindingJob(
            name=source.name[: 100 - len(suffix)].rstrip() + suffix,
            region_json=new_region,
            survey_mode=source.survey_mode,
            use_geo_scanner=source.use_geo_scanner,
            **scope.owned(),
        )
        session.add(job)
        session.flush()
        result = responses(session, scope, [job])[0]
        session.commit()
        return result


@router.delete("/exploration/jobs/{job_id}", status_code=204)
def remove_pathfinding_job(job_id: int, scope: RequestScope):
    rate_limits.consume(("pathfinding-job", scope.user.id), 60, burst=10)
    with Session(get_engine()) as session:
        lock_mining(session, scope.org.id)
        delete_job(session, require_job(session, scope, job_id, edit=True))
        session.commit()


def require_assignable_job(session, scope, job_id):
    job = require_job(session, scope, job_id)
    if not can_edit(scope, job) and not scope.org.share_control:
        raise HTTPException(403, "Pathfinding job assignment is not shared")


def change_assignment(session, computer_id, job_id):
    assignment = session.get(PathfindingAssignment, computer_id)
    previous = assignment.job_id if assignment else None
    if job_id == previous:
        return
    run = session.get(ExplorationJob, computer_id)
    connected_and_busy = (
        computer_manager.get_connection(computer_id) is not None
        and not computer_manager.mining_executor_idle(computer_id)
    )
    if (
        (run is not None and run.status not in STOPPED)
        or connected_and_busy
        or unfinished_mine(session, computer_id)
        or unfinished_build(session, computer_id)
    ):
        raise HTTPException(409, "Turtle must be idle before changing its assignment")
    if job_id is None:
        session.delete(assignment)
    elif assignment is None:
        session.add(PathfindingAssignment(computer_id=computer_id, job_id=job_id))
    else:
        assignment.job_id = job_id


@router.put("/exploration/assignment/{computer_id}", response_model=SetPathfindingAssignment)
def set_assignment(computer_id: int, data: SetPathfindingAssignment, scope: RequestScope):
    rate_limits.consume(("pathfinding-assignment", scope.user.id), 30, burst=8)
    with device_lock(computer_id), Session(get_engine()) as session:
        lock_mining(session, scope.org.id)
        region_turtle(session, scope, computer_id, edit=True)
        if data.job_id is not None:
            require_assignable_job(session, scope, data.job_id)
        change_assignment(session, computer_id, data.job_id)
        session.commit()
        return data


@router.put("/exploration/jobs/{job_id}/assignments", status_code=204)
def assign_pathfinding_turtles(job_id: int, data: ComputerSelection, scope: RequestScope):
    rate_limits.consume(("pathfinding-assignment", scope.user.id), 30, burst=8)
    with ExitStack() as locks, Session(get_engine()) as session:
        # Take device locks in a fixed order before the organisation's job lock.
        for computer_id in sorted(data.computer_ids):
            locks.enter_context(device_lock(computer_id))
        lock_mining(session, scope.org.id)
        require_assignable_job(session, scope, job_id)
        for computer_id in data.computer_ids:
            try:
                region_turtle(session, scope, computer_id, edit=True)
                change_assignment(session, computer_id, job_id)
            except HTTPException as error:
                raise HTTPException(
                    error.status_code, f"Turtle #{computer_id}: {error.detail}"
                ) from error
        session.commit()


@router.post("/exploration/jobs/{job_id}/fill")
def select_job_gap(job_id: int, data: FillExplorationGap, scope: RequestScope):
    rate_limits.consume(("exploration-fill", scope.user.id), 30, burst=3)
    with Session(get_engine()) as session:
        require_job(session, scope, job_id, edit=True)
        return select_world_gap(session, scope, data)


@router.get("/exploration/{computer_id}/region")
def get_region(computer_id: int, scope: RequestScope):
    with Session(get_engine()) as session:
        computer = region_turtle(session, scope, computer_id)
        job = assigned_job(session, computer)
        return {
            "region": job_region(job) if job else load_region(session, computer),
            "supports_cube_bounds": True,
        }


@router.put("/exploration/{computer_id}/region")
def set_region(computer_id: int, data: SetExplorationRegion, scope: RequestScope):
    with device_lock(computer_id), Session(get_engine()) as session:
        lock_mining(session, scope.org.id)
        computer = region_turtle(session, scope, computer_id, edit=True)
        rate_limits.consume(("exploration-region", scope.user.id), 30, burst=5)
        run = session.get(ExplorationJob, computer_id)
        if run and run.status not in STOPPED:
            raise HTTPException(409, "Pause exploration before changing its region")
        job = assigned_job(session, computer)
        region_json = serialize_region(session, data.region)
        if job:
            other = session.exec(
                select(PathfindingAssignment.computer_id).where(
                    PathfindingAssignment.job_id == job.id,
                    PathfindingAssignment.computer_id != computer_id,
                )
            ).first()
            if not job.legacy or job.owner_id != computer.owner_id or other is not None:
                raise HTTPException(409, "Edit the shared region from its Pathfinding job")
            if region_json is None:
                delete_job(session, job)
            else:
                require_inactive(session, job.id)
                set_job_survey(session, job, region_json, job.survey_mode)
        else:
            # Reject old rows whose scope no longer matches the turtle.
            load_region(session, computer)
            stored = session.get(ExplorationRegion, computer_id)
            if stored:
                session.delete(stored)
            if region_json is not None:
                job = legacy_job(computer, region_json)
                session.add(job)
                session.flush()
                session.add(PathfindingAssignment(computer_id=computer_id, job_id=job.id))
        session.commit()
        return {"region": data.region}


@router.post("/exploration/{computer_id}/fill")
def select_gap(computer_id: int, data: FillExplorationGap, scope: RequestScope):
    with Session(get_engine()) as session:
        computer = region_turtle(session, scope, computer_id, edit=True)
        rate_limits.consume(("exploration-fill", scope.user.id), 30, burst=3)
        return select_world_gap(session, scope, data, computer)


def select_world_gap(session, scope, data, computer=None):
    world = WorldMap(
        session,
        scope,
        computer.id if computer else None,
        (computer.x, computer.y, computer.z) if computer else None,
        get_settings(),
    )
    try:
        return {"region": fill_gap(world, data)}
    except PlanningLimit as error:
        raise HTTPException(422, str(error))
    except ValidationError:
        raise HTTPException(422, "Gap exceeds the exact region run limit")


@router.post("/device/exploration")
async def exploration_control(data: ExplorationRequest, request: Request):
    # Bearer capability only. Browser cookies are not accepted as device authority.
    response, pose, observations, change = await run_in_threadpool(
        control, request.headers.get("authorization"), data
    )
    if pose:
        computer = await run_in_threadpool(
            update_computer, response["computer_id"], {**pose, "fuel": data.fuel}
        )
        await client_events.publish("computer", computer)
        await client_events.publish_batch("block", observations)
    if change:
        status, reason = change
        entry = await run_in_threadpool(
            append_log,
            response["computer_id"],
            "warning" if status == "paused" else "info",
            "Exploration: " + reason,
        )
        await client_events.publish("log", entry)
    return response


async def _upload_scan(data: GeoScanBatch, request: Request, *, manual: bool = False):
    try:
        count, blocks = await run_in_threadpool(
            upload_geoscan, request.headers.get("authorization"), data, manual=manual
        )
    except IntegrityError:
        raise HTTPException(503, "Terrain changed during scan upload; retry the batch")
    await client_events.publish_batch("block", blocks)
    return {"accepted": count}


@router.post("/device/exploration/scan")
async def exploration_scan(data: GeoScanBatch, request: Request):
    return await _upload_scan(data, request)


@router.post("/device/exploration/manual-scan")
async def manual_scan_upload(data: GeoScanBatch, request: Request):
    return await _upload_scan(data, request, manual=True)


@router.get("/exploration/{computer_id}")
def exploration_status(computer_id: int, scope: RequestScope):
    with Session(get_engine()) as session:
        if (
            session.exec(
                scope.query(Computer).where(Computer.id == computer_id)
            ).first()
            is None
        ):
            raise HTTPException(404, "Turtle not found")
        job = session.get(ExplorationJob, computer_id)
        if job is None:
            return {"status": "idle", "reason": "No server exploration job yet"}
        return {
            "status": job.status,
            "reason": job.reason,
            "steps": job.steps,
            "visits": job.visits,
            "home": {"x": job.home_x, "y": job.home_y, "z": job.home_z},
        }
