"""Manual portable backups. Import preview never changes stored data."""

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import ValidationError
from app.core.database import SessionDep
from app.core.security import CurrentUser, audit
from app.core.rate_limits import rate_limits
from app.schemas.world_backup import BackupImport, MAX_BACKUP_BYTES
from app.services.access import RequestScope
from app.services.world_backup import export_world, preview_import, restore_world
from app.websockets.events import client_events

router = APIRouter(prefix="/world-backups", tags=["backups"])


async def read_import(request):
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        # Allow a small envelope around a maximum-sized archive.
        if len(data) > MAX_BACKUP_BYTES + 4096:
            raise HTTPException(413, "Backup exceeds the 64 MiB file limit")
    try:
        return BackupImport.model_validate_json(data)
    except ValidationError as error:
        message = error.errors(include_input=False, include_context=False)[0]["msg"]
        raise HTTPException(422, "Invalid world backup: " + message[:200])


@router.get("/export")
def export_backup(user: CurrentUser, scope: RequestScope, session: SessionDep):
    rate_limits.consume(("world-backup-export", user.id), 5, burst=2)
    data = export_world(session, scope)
    audit(session, "world_backup_exported", user, scope.world_id)
    filename = f"cc-world-{scope.world_id}-{scope.dimension.replace(':', '-').replace('/', '-')}.json"
    return Response(
        data,
        media_type="application/json",
        headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post("/preview")
async def preview_backup(
    request: Request, user: CurrentUser, session: SessionDep, response: Response
):
    rate_limits.consume(("world-backup-preview", user.id), 20, burst=5)
    data = await read_import(request)
    response.headers["Cache-Control"] = "private, no-store"
    return preview_import(session, user, data.backup)


@router.post("/import")
async def import_backup(
    request: Request, user: CurrentUser, session: SessionDep, response: Response
):
    rate_limits.consume(("world-backup-import-request", user.id), 10, burst=3)
    data = await read_import(request)
    result = restore_world(
        session,
        user,
        data,
        lambda: rate_limits.consume(("world-backup-import-write", user.id), 3, burst=1),
    )
    audit(session, "world_backup_imported", user, result["world_id"])
    await client_events.invalidate(org_id=user.org_id)
    response.headers["Cache-Control"] = "private, no-store"
    return result
