"""Transactional map/folder restores with ownership, quota and stale-preview checks."""

from datetime import datetime, timezone
from hashlib import sha256
import json
import unicodedata

from fastapi import HTTPException
from sqlalchemy import delete, func, insert
from sqlalchemy.exc import IntegrityError
from sqlmodel import select

from app.core.security import policy, require_admin
from app.models.auth import World
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.explorer_folder import ExplorerFolder, ExplorerFolderJob, ExplorerFolderMember
from app.schemas.world_backup import MAX_BACKUP_BLOCKS, MAX_BACKUP_BYTES


def owned(user, world_id, dimension):
    return dict(
        org_id=user.org_id, owner_id=user.id, world_id=world_id, dimension=dimension
    )


def count_rows(session, model, **filters):
    return session.exec(
        select(func.count()).select_from(model).filter_by(**filters)
    ).one()


def block_rows(session, scope):
    return session.exec(
        select(Block.x, Block.y, Block.z, Block.name, Block.direction, Block.state, Block.manual_state)
        .filter_by(**scope)
        .order_by(Block.x, Block.y, Block.z)
        .execution_options(yield_per=1000)
    )


def revision(session, user, world, dimension):
    digest = sha256(json.dumps([user.id, world.id, world.name, dimension]).encode())
    scope = owned(user, world.id, dimension)
    for row in block_rows(session, scope):
        digest.update(
            json.dumps(list(row), ensure_ascii=False, separators=(",", ":")).encode()
        )
        digest.update(b"\n")
    for name in session.exec(
        select(ExplorerFolder.name).filter_by(**scope).order_by(ExplorerFolder.name_key)
    ):
        digest.update(json.dumps(name, ensure_ascii=False).encode())
        digest.update(b"\n")
    for member in session.exec(select(ExplorerFolderMember).filter_by(**scope).order_by(ExplorerFolderMember.computer_id)):
        digest.update(json.dumps([member.folder_id, member.computer_id]).encode())
        digest.update(b'\n')
    for member in session.exec(
        select(ExplorerFolderJob).filter_by(**scope)
        .order_by(ExplorerFolderJob.kind, ExplorerFolderJob.job_id)
    ):
        digest.update(json.dumps([member.folder_id, member.kind, member.job_id]).encode())
        digest.update(b"\n")
    return digest.hexdigest()


def export_world(session, scope):
    if count_rows(session, Block, **scope.owned()) > MAX_BACKUP_BLOCKS:
        raise HTTPException(
            413,
            "This view exceeds the 250,000-block backup limit; no partial backup was saved",
        )
    world = session.get(World, scope.world_id)
    payload = {
        "format": "cc-controller-world-backup",
        "scope": "account-world-dimension",
        "version": 1,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "world": {"id": world.id, "name": world.name},
        "dimension": scope.dimension,
        "blocks": [
            {"x": x, "y": y, "z": z, "name": name, "direction": direction}
            | ({"state": state} if state is not None else {})
            | ({"manual_state": manual} if manual is not None else {})
            for x, y, z, name, direction, state, manual in block_rows(session, scope.owned())
        ],
        "folders": [
            {"name": name}
            for name in session.exec(
                select(ExplorerFolder.name)
                .filter_by(**scope.owned())
                .order_by(ExplorerFolder.name_key)
            )
        ],
    }
    data = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    if len(data) > MAX_BACKUP_BYTES:
        raise HTTPException(
            413,
            "This backup exceeds the 64 MiB file limit; no partial backup was saved",
        )
    return data


def target_world(session, user, backup):
    # Matching IDs in another organisation are deliberately invisible.
    return session.exec(
        select(World).where(World.id == backup.world.id, World.org_id == user.org_id)
    ).first()


def check_quota(session, user, backup, target=None):
    config = policy(session)
    if not (config.blocks_per_user or config.blocks_per_org):
        return
    replacing = (
        count_rows(session, Block, **owned(user, target.id, backup.dimension))
        if target
        else 0
    )
    added = len(backup.blocks) - replacing
    if (
        config.blocks_per_user
        and count_rows(session, Block, owner_id=user.id) + added > config.blocks_per_user
    ):
        raise HTTPException(409, "Import would exceed your block quota")
    if (
        config.blocks_per_org
        and count_rows(session, Block, org_id=user.org_id) + added > config.blocks_per_org
    ):
        raise HTTPException(409, "Import would exceed the organisation block quota")


def check_new_world(session, user):
    require_admin(user)
    if count_rows(session, World, org_id=user.org_id) >= 100:
        raise HTTPException(409, "World limit reached")


def preview_import(session, user, backup):
    target = target_world(session, user, backup)
    if target is None:
        check_new_world(session, user)
    check_quota(session, user, backup, target)
    scope = owned(user, target.id, backup.dimension) if target else None
    return {
        "exists": target is not None,
        "world_id": target.id if target else None,
        "world_name": target.name if target else backup.world.name,
        "backup_world_id": backup.world.id,
        "dimension": backup.dimension,
        "blocks": len(backup.blocks),
        "folders": len(backup.folders),
        "existing_blocks": count_rows(session, Block, **scope) if scope else 0,
        "existing_folders": count_rows(session, ExplorerFolder, **scope)
        if scope
        else 0,
        "existing_folder_assignments": (
            count_rows(session, ExplorerFolderMember, **scope)
            + count_rows(session, ExplorerFolderJob, **scope)
        ) if scope else 0,
        "revision": revision(session, user, target, backup.dimension)
        if target
        else None,
        "can_create_world": user.role in ("owner", "admin"),
    }


def restore_world(session, user, request, before_write):
    policy(session)  # Initialize defaults before acquiring the restore transaction.
    from app.services.device_service import lock_terrain_writes

    try:
        lock_terrain_writes(session, user.org_id)
        connection = session.connection()
        if (
            connection.dialect.name == "sqlite"
            and not connection.connection.driver_connection.in_transaction
        ):
            # Keep the preview revision check and all replacements atomic with
            # concurrent observation/folder writes on the default SQLite backend.
            connection.exec_driver_sql("BEGIN IMMEDIATE")
        return _restore_world(session, user, request, before_write)
    except Exception:
        session.rollback()
        raise


def _restore_world(session, user, request, before_write):
    backup = request.backup
    target = target_world(session, user, backup)
    if request.as_new:
        target = None
    if target is not None:
        if not request.overwrite:
            raise HTTPException(
                409,
                "A world with this ID already exists. Preview and confirm before overwriting your data",
            )
        if request.expected_revision != revision(
            session, user, target, backup.dimension
        ):
            raise HTTPException(
                409,
                "The target changed since the preview. Reopen the backup and confirm again; pause mapping before restoring",
            )
    else:
        if request.overwrite:
            raise HTTPException(
                409, "The world no longer matches the preview. Reopen the backup"
            )
        check_new_world(session, user)
    check_quota(session, user, backup, target)
    if target:
        occupied = set(
            session.exec(
                select(Computer.x, Computer.y, Computer.z).filter_by(
                    **owned(user, target.id, backup.dimension)
                )
            ).all()
        )
        if any((block.x, block.y, block.z) in occupied for block in backup.blocks):
            raise HTTPException(
                409,
                "Backup blocks overlap enrolled device positions. Import as a separate world instead",
            )
    before_write()
    try:
        if target is None:
            # The archive ID is a collision check, never an instruction to
            # manipulate global primary keys or another organisation's world.
            target = World(org_id=user.org_id, name=backup.world.name)
            session.add(target)
            session.flush()
        scope = owned(user, target.id, backup.dimension)
        session.exec(delete(Block).filter_by(**scope))
        session.exec(delete(ExplorerFolderMember).filter_by(**scope))
        session.exec(delete(ExplorerFolderJob).filter_by(**scope))
        session.exec(delete(ExplorerFolder).filter_by(**scope))
        for start in range(0, len(backup.blocks), 1000):
            session.execute(
                insert(Block),
                [
                    {**scope, **row.model_dump()}
                    for row in backup.blocks[start : start + 1000]
                ],
            )
        if backup.folders:
            session.execute(
                insert(ExplorerFolder),
                [
                    {
                        **scope,
                        "name": row.name,
                        "name_key": unicodedata.normalize("NFKC", row.name).casefold(),
                    }
                    for row in backup.folders
                ],
            )
        session.commit()
        session.refresh(target)
    except IntegrityError:
        session.rollback()
        raise HTTPException(
            409, "The target changed during import. Reopen the backup and try again"
        )
    except Exception:
        session.rollback()
        raise
    return {
        "world_id": target.id,
        "world_name": target.name,
        "dimension": backup.dimension,
        "blocks": len(backup.blocks),
        "folders": len(backup.folders),
        "overwritten": request.overwrite,
    }
