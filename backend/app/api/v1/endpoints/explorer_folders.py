"""Account-private, view-scoped organization folders."""

import unicodedata
from fastapi import APIRouter, HTTPException
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlmodel import select
from app.core.database import SessionDep
from app.core.rate_limits import rate_limits
from app.core.security import audit
from app.models.explorer_folder import ExplorerFolder
from app.schemas.explorer_folder import ExplorerFolderCreate, ExplorerFolderResponse
from app.services.access import RequestScope

router = APIRouter(prefix="/explorer/folders", tags=["explorer"])
FOLDERS_PER_VIEW = 100


def folder_query(scope):
    # Folder names remain private even when devices/maps are shared or the user is an admin.
    return select(ExplorerFolder).filter_by(**scope.owned())


@router.get("", response_model=list[ExplorerFolderResponse])
def list_folders(session: SessionDep, scope: RequestScope):
    return session.exec(
        folder_query(scope).order_by(ExplorerFolder.name_key, ExplorerFolder.id)
    ).all()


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
    return folder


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
    return folder


@router.delete("/{folder_id}", status_code=204)
def delete_folder(folder_id: int, session: SessionDep, scope: RequestScope):
    folder = owned_folder(folder_id, session, scope)
    rate_limits.consume(("explorer-folder-edit", scope.user.id), 30, burst=5)
    # All folders are empty: the model has no device membership or child folders.
    # Any future membership feature must add an atomic non-empty check here.
    session.delete(folder)
    session.commit()
    audit(session, "explorer_folder_deleted", scope.user, folder_id)
