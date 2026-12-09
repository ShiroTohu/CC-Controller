"""Account-private, view-scoped organization folders."""

import unicodedata
from collections import defaultdict

from fastapi import APIRouter, HTTPException
from sqlalchemy import delete, func
from sqlalchemy.exc import IntegrityError
from sqlmodel import select
from app.core.database import SessionDep
from app.core.rate_limits import rate_limits
from app.core.security import audit
from app.models.explorer_folder import ExplorerFolder, ExplorerFolderJob, ExplorerFolderMember
from app.models.computers import Computer
from app.schemas.explorer_folder import (
    ExplorerFolderCreate,
    ExplorerFolderResponse,
    ExplorerJobRef,
    ExplorerMove,
)
from app.services.access import RequestScope
from app.services.device_service import lock_terrain_writes
from app.services.explorer_jobs import visible_folder_jobs, visible_job_ids

router = APIRouter(prefix="/explorer/folders", tags=["explorer"])
FOLDERS_PER_VIEW = 100


def folder_query(scope):
    # Folder names remain private even when devices/maps are shared or the user is an admin.
    return select(ExplorerFolder).filter_by(**scope.owned())


def visible_folder_devices(scope):
    return (
        select(ExplorerFolderMember)
        .filter_by(**scope.owned())
        .where(ExplorerFolderMember.computer_id.in_(scope.query(Computer).with_only_columns(Computer.id)))
    )


@router.get("", response_model=list[ExplorerFolderResponse])
def list_folders(session: SessionDep, scope: RequestScope):
    folders = session.exec(
        folder_query(scope).order_by(ExplorerFolder.name_key, ExplorerFolder.id)
    ).all()
    by_id = {folder.id: ExplorerFolderResponse.model_validate(folder) for folder in folders}
    for member in session.exec(visible_folder_devices(scope).order_by(ExplorerFolderMember.computer_id)):
        if member.folder_id in by_id:
            by_id[member.folder_id].computer_ids.append(member.computer_id)
    for member in session.exec(
        visible_folder_jobs(scope).order_by(ExplorerFolderJob.kind, ExplorerFolderJob.job_id)
    ):
        if member.folder_id in by_id:
            by_id[member.folder_id].jobs.append(ExplorerJobRef(kind=member.kind, id=member.job_id))
    return list(by_id.values())


@router.post("/move", response_model=list[ExplorerFolderResponse])
def move_items(data: ExplorerMove, session: SessionDep, scope: RequestScope):
    # Job deletion, turtle deletion and world restore use the same write lock.
    lock_terrain_writes(session, scope.user.org_id)
    if data.folder_id is not None:
        owned_folder(data.folder_id, session, scope)

    if data.computer_ids:
        visible = session.exec(
            scope.query(Computer).with_only_columns(Computer.id).where(Computer.id.in_(data.computer_ids))
        ).all()
        if set(visible) != set(data.computer_ids):
            raise HTTPException(404, "A selected device is not available in this view")
    jobs_by_kind = defaultdict(set)
    for job in data.jobs:
        jobs_by_kind[job.kind].add(job.id)
    for kind, ids in jobs_by_kind.items():
        visible = session.exec(visible_job_ids(scope, kind, ids)).all()
        if set(visible) != ids:
            raise HTTPException(404, "A selected job is not available in this view")

    rate_limits.consume(("explorer-folder-edit", scope.user.id), 30, burst=5)
    account = scope.owned()
    if data.computer_ids:
        session.exec(
            delete(ExplorerFolderMember).filter_by(**account)
            .where(ExplorerFolderMember.computer_id.in_(data.computer_ids))
        )
    for kind, ids in jobs_by_kind.items():
        session.exec(
            delete(ExplorerFolderJob).filter_by(**account, kind=kind)
            .where(ExplorerFolderJob.job_id.in_(ids))
        )
    if data.folder_id is not None:
        target = {**account, "folder_id": data.folder_id}
        session.add_all([
            *(ExplorerFolderMember(**target, computer_id=id) for id in data.computer_ids),
            *(ExplorerFolderJob(**target, kind=job.kind, job_id=job.id) for job in data.jobs),
        ])
    try:
        audit(
            session,
            "explorer_items_moved" if data.jobs else "explorer_devices_moved",
            scope.user,
            data.folder_id,
        )
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "Folder assignment changed; refresh and try again")
    return list_folders(session, scope)


@router.post("", response_model=ExplorerFolderResponse, status_code=201)
def create_folder(data: ExplorerFolderCreate, session: SessionDep, scope: RequestScope):
    rate_limits.consume(("explorer-folder-create", scope.user.id), 10, burst=3)
    lock_terrain_writes(session, scope.user.org_id)
    count = session.exec(
        folder_query(scope).with_only_columns(func.count(ExplorerFolder.id))
    ).one()
    if count >= FOLDERS_PER_VIEW:
        raise HTTPException(409, "Folder limit reached for this world/dimension")
    folder = ExplorerFolder(
        **scope.owned(),
        name=data.name,
        name_key=unicodedata.normalize("NFKC", data.name).casefold(),
    )
    session.add(folder)
    try:
        session.flush()
        result = ExplorerFolderResponse.model_validate(folder)
        audit(session, "explorer_folder_created", scope.user, folder.id)
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "A folder with this name already exists in this view")
    return result


def owned_folder(folder_id, session, scope):
    folder = session.exec(
        folder_query(scope).where(ExplorerFolder.id == folder_id)
    ).first()
    if folder is None:
        raise HTTPException(404, "Folder not found")
    return folder


@router.patch("/{folder_id}", response_model=ExplorerFolderResponse)
def rename_folder(
    folder_id: int, data: ExplorerFolderCreate, session: SessionDep, scope: RequestScope
):
    lock_terrain_writes(session, scope.user.org_id)
    folder = owned_folder(folder_id, session, scope)
    rate_limits.consume(("explorer-folder-edit", scope.user.id), 30, burst=5)
    folder.name = data.name
    folder.name_key = unicodedata.normalize("NFKC", data.name).casefold()
    session.add(folder)
    try:
        result = next(row for row in list_folders(session, scope) if row.id == folder_id)
        audit(session, "explorer_folder_renamed", scope.user, folder_id)
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "A folder with this name already exists in this view")
    return result


@router.delete("/{folder_id}", status_code=204)
def delete_folder(folder_id: int, session: SessionDep, scope: RequestScope):
    lock_terrain_writes(session, scope.user.org_id)
    folder = owned_folder(folder_id, session, scope)
    rate_limits.consume(("explorer-folder-edit", scope.user.id), 30, burst=5)
    if session.exec(visible_folder_devices(scope).filter_by(folder_id=folder_id).limit(1)).first():
        raise HTTPException(409, "Move the devices out before deleting this folder")
    if session.exec(visible_folder_jobs(scope).filter_by(folder_id=folder_id).limit(1)).first():
        raise HTTPException(409, "Move the jobs out before deleting this folder")
    # Stale or no-longer-visible assignments are private Explorer metadata.
    target = {**scope.owned(), "folder_id": folder_id}
    session.exec(delete(ExplorerFolderMember).filter_by(**target))
    session.exec(delete(ExplorerFolderJob).filter_by(**target))
    session.delete(folder)
    audit(session, "explorer_folder_deleted", scope.user, folder_id)
