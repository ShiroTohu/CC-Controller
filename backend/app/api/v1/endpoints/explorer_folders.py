"""Account-private, view-scoped organization folders."""

import unicodedata
from fastapi import APIRouter, HTTPException
from sqlalchemy import func, delete
from sqlalchemy.exc import IntegrityError
from sqlmodel import select
from app.core.database import SessionDep
from app.core.rate_limits import rate_limits
from app.core.security import audit
from app.models.explorer_folder import ExplorerFolder, ExplorerFolderMember
from app.models.computers import Computer
from app.schemas.explorer_folder import ExplorerFolderCreate, ExplorerFolderResponse, ExplorerMove
from app.services.access import RequestScope

router = APIRouter(prefix="/explorer/folders", tags=["explorer"])
FOLDERS_PER_VIEW = 100


def folder_query(scope):
    # Folder names remain private even when devices/maps are shared or the user is an admin.
    return select(ExplorerFolder).filter_by(**scope.owned())


@router.get("", response_model=list[ExplorerFolderResponse])
def list_folders(session: SessionDep, scope: RequestScope):
    folders = session.exec(
        folder_query(scope).order_by(ExplorerFolder.name_key, ExplorerFolder.id)
    ).all()
    visible = {row.id for row in session.exec(scope.query(Computer)).all()}
    members = session.exec(select(ExplorerFolderMember).filter_by(**scope.owned())).all()
    return [{'id':folder.id, 'name':folder.name,
             'computer_ids': sorted(member.computer_id for member in members
                                    if member.folder_id == folder.id and member.computer_id in visible)}
            for folder in folders]


@router.post('/move', response_model=list[ExplorerFolderResponse])
def move_devices(data: ExplorerMove, session: SessionDep, scope: RequestScope):
    if data.folder_id is not None:
        owned_folder(data.folder_id, session, scope)
    visible = {row.id for row in session.exec(scope.query(Computer).where(Computer.id.in_(data.computer_ids))).all()}
    if visible != set(data.computer_ids):
        raise HTTPException(404, 'A selected device is not available in this view')
    rate_limits.consume(('explorer-folder-edit', scope.user.id), 30, burst=5)
    session.exec(delete(ExplorerFolderMember).filter_by(**scope.owned()).where(ExplorerFolderMember.computer_id.in_(data.computer_ids)))
    if data.folder_id is not None:
        for computer_id in data.computer_ids:
            session.add(ExplorerFolderMember(**scope.owned(), folder_id=data.folder_id, computer_id=computer_id))
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, 'Folder assignment changed; refresh and try again')
    audit(session, 'explorer_devices_moved', scope.user, data.folder_id)
    return list_folders(session, scope)


@router.post("", response_model=ExplorerFolderResponse, status_code=201)
def create_folder(data: ExplorerFolderCreate, session: SessionDep, scope: RequestScope):
    rate_limits.consume(("explorer-folder-create", scope.user.id), 10, burst=3)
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
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "A folder with this name already exists in this view")
    session.refresh(folder)
    audit(session, "explorer_folder_created", scope.user, folder.id)
    session.refresh(folder)
    return {'id':folder.id, 'name':folder.name, 'computer_ids':[]}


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
    folder = owned_folder(folder_id, session, scope)
    rate_limits.consume(("explorer-folder-edit", scope.user.id), 30, burst=5)
    folder.name = data.name
    folder.name_key = unicodedata.normalize("NFKC", data.name).casefold()
    session.add(folder)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "A folder with this name already exists in this view")
    audit(session, "explorer_folder_renamed", scope.user, folder_id)
    session.refresh(folder)
    return next(row for row in list_folders(session, scope) if row['id'] == folder_id)


@router.delete("/{folder_id}", status_code=204)
def delete_folder(folder_id: int, session: SessionDep, scope: RequestScope):
    folder = owned_folder(folder_id, session, scope)
    rate_limits.consume(("explorer-folder-edit", scope.user.id), 30, burst=5)
    members = session.exec(select(ExplorerFolderMember).filter_by(**scope.owned(), folder_id=folder_id)).all()
    visible = {row.id for row in session.exec(scope.query(Computer)).all()}
    if any(member.computer_id in visible for member in members):
        raise HTTPException(409, 'Move the devices out before deleting this folder')
    # Stale or no-longer-visible assignments are private metadata, not real devices.
    session.exec(delete(ExplorerFolderMember).filter_by(**scope.owned(), folder_id=folder_id))
    session.delete(folder)
    session.commit()
    audit(session, "explorer_folder_deleted", scope.user, folder_id)
