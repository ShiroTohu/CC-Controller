"""Account-private Explorer placement for saved jobs."""

from sqlalchemy import and_, delete, or_
from sqlmodel import select

from app.models.building import BuildJob
from app.models.exploration import PathfindingJob
from app.models.explorer_folder import ExplorerFolderJob
from app.models.mining import MineJob

JOB_MODELS = {"mining": MineJob, "build": BuildJob, "pathfinding": PathfindingJob}


def visible_job_ids(scope, kind, ids=None):
    model = JOB_MODELS[kind]
    query = scope.query(model).with_only_columns(model.id)
    if model is not PathfindingJob:
        query = query.where(model.deleted.is_(False))
    if ids is not None:
        query = query.where(model.id.in_(ids))
    return query


def visible_folder_jobs(scope):
    visible = [
        and_(
            ExplorerFolderJob.kind == kind,
            ExplorerFolderJob.job_id.in_(visible_job_ids(scope, kind)),
        )
        for kind in JOB_MODELS
    ]
    return select(ExplorerFolderJob).filter_by(**scope.owned()).where(or_(*visible))


def remove_job_placements(session, kind, job_ids):
    session.exec(
        delete(ExplorerFolderJob)
        .where(ExplorerFolderJob.kind == kind, ExplorerFolderJob.job_id.in_(job_ids))
    )
