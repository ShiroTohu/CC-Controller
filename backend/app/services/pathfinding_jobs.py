"""Shared Pathfinding geometry, assignments and bounded-run coordination."""

from fastapi import HTTPException
from sqlmodel import delete, select, update

from app.models.computers import Computer
from app.models.exploration import ExplorationJob, PathfindingAssignment, PathfindingJob
from app.schemas.exploration_region import REGION_ADAPTER, PathfindingJobResponse
from app.services.exploration_region import SCOPE_KEYS
from app.services.explorer_jobs import remove_job_placements

STOPPED = ("paused", "completed")
WORLD_KEYS = ("org_id", "world_id", "dimension")


def can_edit(scope, job):
    return job.owner_id == scope.user.id or scope.user.role in ("owner", "admin")


def require_job(session, scope, job_id, *, edit=False):
    job = session.exec(scope.query(PathfindingJob).where(PathfindingJob.id == job_id)).first()
    if job is None:
        raise HTTPException(404, "Pathfinding job not found")
    if edit and not can_edit(scope, job):
        raise HTTPException(403, "Only the job owner or an administrator can edit this Pathfinding job")
    return job


def active_runs():
    return select(ExplorationJob).where(ExplorationJob.status.not_in(STOPPED))


def require_inactive(session, job_id):
    if session.exec(active_runs().where(ExplorationJob.pathfinding_job_id == job_id)).first():
        raise HTTPException(409, "Pause exploration before changing this Pathfinding job")


def assigned_job(session, computer, expected_id=None):
    assignment = session.get(PathfindingAssignment, computer.id)
    if expected_id is not None and (assignment is None or assignment.job_id != expected_id):
        raise HTTPException(409, "Turtle is no longer assigned to this Pathfinding job")
    if assignment is None:
        return None
    job = session.get(PathfindingJob, assignment.job_id)
    if job is None or any(getattr(job, key) != getattr(computer, key) for key in WORLD_KEYS):
        raise HTTPException(409, "Pathfinding assignment is outside the turtle's current world")
    return job


def startable_job(session, computer, expected_id=None):
    job = assigned_job(session, computer, expected_id)
    if job is None:
        return None
    if job.region_json is None:
        raise HTTPException(409, "Apply a region to the assigned Pathfinding job before starting")
    if session.exec(
        active_runs().where(
            ExplorationJob.pathfinding_job_id == job.id,
            ExplorationJob.computer_id != computer.id,
        )
    ).first():
        raise HTTPException(409, "Another turtle is running this Pathfinding job")
    return job


def job_region(job):
    return REGION_ADAPTER.validate_json(job.region_json) if job.region_json else None


def set_job_survey(session, job, region_json, survey_mode):
    if (job.region_json, job.survey_mode) == (region_json, survey_mode):
        return
    job.region_json, job.survey_mode = region_json, survey_mode
    job.completed = False
    # A paused turtle may still need to finish returning from the previous survey.
    session.exec(
        update(ExplorationJob)
        .where(
            ExplorationJob.pathfinding_job_id == job.id,
            ExplorationJob.survey_exhausted.is_(True),
        )
        .values(survey_exhausted=False)
    )


def responses(session, scope, jobs):
    if not jobs:
        return []
    ids = [job.id for job in jobs]
    visible = scope.query(Computer).where(Computer.type == "turtle").with_only_columns(Computer.id)
    assignments = {job_id: [] for job_id in ids}
    for job_id, computer_id in session.exec(
        select(PathfindingAssignment.job_id, PathfindingAssignment.computer_id)
        .where(
            PathfindingAssignment.job_id.in_(ids),
            PathfindingAssignment.computer_id.in_(visible),
        )
        .order_by(PathfindingAssignment.computer_id)
    ):
        assignments[job_id].append(computer_id)
    active = {}
    paused = {}
    for job_id, computer_id, status in session.exec(
        select(ExplorationJob.pathfinding_job_id, ExplorationJob.computer_id, ExplorationJob.status)
        .where(ExplorationJob.pathfinding_job_id.in_(ids), ExplorationJob.status != "completed")
    ):
        if status == "paused":
            paused.setdefault(job_id, set()).add(computer_id)
        else:
            active[job_id] = computer_id
    return [
        PathfindingJobResponse(
            id=job.id,
            name=job.name,
            region=job_region(job),
            survey_mode=job.survey_mode,
            use_geo_scanner=job.use_geo_scanner,
            computer_ids=assignments[job.id],
            active_computer_id=(
                active[job.id] if active.get(job.id) in assignments[job.id] else None
            ),
            paused_computer_ids=[
                computer_id for computer_id in assignments[job.id]
                if computer_id in paused.get(job.id, ())
            ],
            active=job.id in active,
            completed=job.completed and job.id not in active,
            can_edit=can_edit(scope, job),
        )
        for job in jobs
    ]


def legacy_job(computer, region_json):
    label = computer.label.strip() or f"Turtle {computer.id}"
    return PathfindingJob(
        name=f"Pathfinding — {label}"[:100],
        region_json=region_json,
        survey_mode="exact",
        legacy=True,
        **{key: getattr(computer, key) for key in SCOPE_KEYS},
    )


def delete_job(session, job):
    require_inactive(session, job.id)
    remove_job_placements(session, "pathfinding", [job.id])
    # SQLite configurations without foreign key enforcement need explicit cleanup.
    session.exec(delete(PathfindingAssignment).where(PathfindingAssignment.job_id == job.id))
    session.exec(
        update(ExplorationJob)
        .where(ExplorationJob.pathfinding_job_id == job.id)
        .values(pathfinding_job_id=None)
    )
    session.delete(job)
