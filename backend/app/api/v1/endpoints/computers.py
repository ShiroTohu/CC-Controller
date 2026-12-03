import asyncio
from fastapi import APIRouter, HTTPException, Query, Response
from app.core.database import SessionDep
from app.core.rate_limits import rate_limits
from app.core.security import audit
from app.schemas.computer import (
    ComputerCreate,
    ComputerUpdate,
    ComputerResponse,
    CommandExecuteRequest,
    CommandExecuteResponse,
)
from app.services.access import RequestScope
from app.services.computer_service import ComputerService
from app.services.device_service import disconnect_device
from app.services.telemetry_service import recent_logs
from app.services.mine_runtime import pause_for_manual
from app.schemas.program import (
    ProgramRequest,
    ProgramResponse,
    BatchProgramRequest,
    BatchProgramResponse,
)
from app.schemas.filesystem import (
    DirectoryQuery,
    DirectoryResult,
    FileEdit,
    FileQuery,
    FileResponse,
    NamedFileEdit,
    protected_path,
)
from app.schemas.telemetry import EquipmentEquipRequest, EquipmentLockRequest
from app.schemas.manual_control import ManualRequest
from app.websockets.manager import computer_manager

router = APIRouter(prefix="/computers", tags=["computers"])


def owned_turtle_for_equipment(
    computer_id: int, session: SessionDep, scope: RequestScope
):
    turtle = ComputerService(session, scope).get_computer_by_id(computer_id)
    if turtle is None or turtle.type != "turtle":
        raise HTTPException(404, "Turtle not found")
    if turtle.owner_id != scope.user.id:
        raise HTTPException(403, "Only the turtle owner can change its equipment")
    rate_limits.consume(("equipment-user", scope.user.id), 30, burst=4)
    return turtle


@router.post("/{computer_id}/equipment-lock")
async def set_equipment_lock(
    computer_id: int,
    data: EquipmentLockRequest,
    session: SessionDep,
    scope: RequestScope,
):
    turtle = owned_turtle_for_equipment(computer_id, session, scope)
    computer_manager.require_unreserved(turtle.id)
    await computer_manager.request_equipment_lock(turtle.id, data)
    return {"side": data.side, "locked": data.locked}


@router.post("/{computer_id}/equipment-equip")
async def equip_upgrade(
    computer_id: int,
    data: EquipmentEquipRequest,
    session: SessionDep,
    scope: RequestScope,
):
    turtle = owned_turtle_for_equipment(computer_id, session, scope)
    computer_manager.require_unreserved(turtle.id)
    await computer_manager.request_equipment_equip(turtle.id, data)
    return {"side": data.side, "item": data.item}


@router.post("/{computer_id}/manual")
async def manual_control(
    computer_id: int,
    data: ManualRequest,
    session: SessionDep,
    scope: RequestScope,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    row = ComputerService(session, scope).get_computer_by_id(computer_id)
    if row is None:
        raise HTTPException(404, "Turtle not found")
    if row.type != "turtle":
        raise HTTPException(409, "Manual control is only supported on turtles")
    if row.owner_id != scope.user.id and not scope.org.share_control:
        raise HTTPException(403, "Turtle control is not shared")
    rate_limits.consume(("manual-user", scope.user.id), 720, burst=12)
    rate_limits.consume(("manual-device", row.id), 600, burst=10)
    if data.action in {"begin", "end"}:
        audit(session, "manual_" + data.action + "_requested", scope.user, row.id)
    if data.action == "begin":
        pause_for_manual(row.id, row.org_id)
    return await computer_manager.manual.request(row.id, scope.user.id, data)


@router.post("/program-batch", response_model=BatchProgramResponse)
async def control_program_batch(
    data: BatchProgramRequest, session: SessionDep, scope: RequestScope
):
    # Authorize the entire explicit selection before delivering any command.
    rows = []
    for computer_id in data.computer_ids:
        row = ComputerService(session, scope).get_computer_by_id(computer_id)
        if row is None:
            raise HTTPException(404, "A selected turtle is not available in this view")
        if row.owner_id != scope.user.id and not scope.org.share_control:
            raise HTTPException(
                403, "Turtle control is not shared for every selected turtle"
            )
        if row.type != "turtle":
            raise HTTPException(409, "Program controls are only supported on turtles")
        rows.append(row)
    rate_limits.consume(("program-control-user", scope.user.id), 20, burst=4)
    for row in rows:
        rate_limits.consume(("program-control-device", row.id), 20, burst=4)
    for row in rows:
        audit(session, "explorer_" + data.action + "_requested", scope.user, row.id)
    gate = asyncio.Semaphore(4)

    async def deliver(computer_id):
        async with gate:
            try:
                if data.action == "start":
                    computer_manager.require_unreserved(computer_id)
                return await computer_manager.request_program(computer_id, data.action)
            except HTTPException as error:
                return {
                    "computer_id": computer_id,
                    "status": "error",
                    "detail": str(error.detail),
                    "status_code": error.status_code,
                }

    results = await asyncio.gather(*(deliver(row.id) for row in rows))
    for result in results:
        audit(
            session,
            "explorer_"
            + data.action
            + "_"
            + ("unconfirmed" if result["status"] == "error" else result["status"]),
            scope.user,
            result["computer_id"],
        )
    return {"program": data.program, "action": data.action, "results": results}


@router.post("/{computer_id}/file", response_model=FileResponse)
async def read_file(
    computer_id: int,
    data: FileQuery,
    session: SessionDep,
    scope: RequestScope,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    row = ComputerService(session, scope).get_computer_by_id(computer_id)
    if row is None:
        raise HTTPException(404, "Turtle not found")
    if row.owner_id != scope.user.id:
        raise HTTPException(403, "Only the turtle owner can open its files")
    if row.type != "turtle":
        raise HTTPException(409, "File browsing is only supported on turtles")
    if data.path.rsplit("/", 1)[-1].lower() == "credentials.json":
        raise HTTPException(403, "Controller credentials cannot be opened")
    rate_limits.consume(("file-read-user", scope.user.id), 60, burst=10)
    rate_limits.consume(("file-read-device", row.id), 60, burst=10)
    result = await computer_manager.request_file(row.id, data.path)
    session.expire_all()
    row = ComputerService(session, scope).get_computer_by_id(computer_id)
    if row is None or row.owner_id != scope.user.id:
        raise HTTPException(403, "Turtle access changed while loading the file")
    return result


@router.post("/{computer_id}/file/edit", status_code=204)
async def edit_file(
    computer_id: int, data: FileEdit, session: SessionDep, scope: RequestScope
):
    row = ComputerService(session, scope).get_computer_by_id(computer_id)
    if row is None:
        raise HTTPException(404, "Turtle not found")
    if row.owner_id != scope.user.id:
        raise HTTPException(403, "Only the turtle owner can edit its files")
    if row.type != "turtle":
        raise HTTPException(409, "File editing is only supported on turtles")
    destination = data.destination if isinstance(data, NamedFileEdit) else data.path
    if protected_path(data.path) or protected_path(destination):
        raise HTTPException(403, "Controller and read-only system files cannot be changed")
    rate_limits.consume(("file-edit-user", scope.user.id), 30, burst=8)
    rate_limits.consume(("file-edit-device", row.id), 30, burst=8)
    await computer_manager.request_file_edit(row.id, data)
    audit(session, "turtle_file_" + data.action, scope.user, row.id)
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.post("/{computer_id}/directory", response_model=DirectoryResult)
async def list_directory(
    computer_id: int, data: DirectoryQuery, session: SessionDep, scope: RequestScope
):
    row = ComputerService(session, scope).get_computer_by_id(computer_id)
    if row is None:
        raise HTTPException(404, "Turtle not found")
    if row.owner_id != scope.user.id:
        raise HTTPException(403, "Only the turtle owner can browse its files")
    if row.type != "turtle":
        raise HTTPException(409, "File browsing is only supported on turtles")
    rate_limits.consume(("directory-user", scope.user.id), 120, burst=20)
    rate_limits.consume(("directory-device", row.id), 120, burst=20)
    return await computer_manager.request_directory(row.id, data)


@router.post("/{computer_id}/program", response_model=ProgramResponse)
async def control_program(
    computer_id: int, data: ProgramRequest, session: SessionDep, scope: RequestScope
):
    row = ComputerService(session, scope).get_computer_by_id(computer_id)
    if row is None:
        raise HTTPException(404, "Turtle not found")
    if row.owner_id != scope.user.id and not scope.org.share_control:
        raise HTTPException(403, "Turtle control is not shared")
    if row.type != "turtle":
        raise HTTPException(409, "Program controls are only supported on turtles")
    rate_limits.consume(("program-control-user", scope.user.id), 20, burst=4)
    rate_limits.consume(("program-control-device", row.id), 20, burst=4)
    audit(session, "explorer_" + data.action + "_requested", scope.user, row.id)
    try:
        if data.action == "start":
            computer_manager.require_unreserved(row.id)
        response = await computer_manager.request_program(row.id, data.action)
    except HTTPException:
        audit(session, "explorer_" + data.action + "_unconfirmed", scope.user, row.id)
        raise
    audit(
        session,
        "explorer_" + data.action + "_" + response["status"],
        scope.user,
        row.id,
    )
    return response


@router.get("/", response_model=list[ComputerResponse])
def get_computers(session: SessionDep, scope: RequestScope):
    return ComputerService(session, scope).get_all_computers()


@router.get("/active/", response_model=list[ComputerResponse])
def get_active_computers(session: SessionDep, scope: RequestScope):
    return ComputerService(session, scope).get_active_computers()


@router.get("/stats/")
def get_connection_stats(session: SessionDep, scope: RequestScope):
    return ComputerService(session, scope).get_connection_stats()


@router.get("/{computer_id}", response_model=ComputerResponse)
def get_computer(computer_id: int, session: SessionDep, scope: RequestScope):
    row = ComputerService(session, scope).get_computer_by_id(computer_id)
    if row is None:
        raise HTTPException(404, f"Computer {computer_id} not found")
    return row


@router.get("/{computer_id}/logs")
def get_logs(
    computer_id: int,
    session: SessionDep,
    scope: RequestScope,
    limit: int = Query(default=200, ge=1, le=500),
):
    if ComputerService(session, scope).get_computer_by_id(computer_id) is None:
        raise HTTPException(404, "Computer not found")
    return recent_logs(session, computer_id, limit)


@router.post("/", response_model=ComputerResponse, status_code=201)
async def create_computer(
    data: ComputerCreate, session: SessionDep, scope: RequestScope
):
    rate_limits.consume(("device-create", scope.user.id), 5)
    row = ComputerService(session, scope).create_computer(data)
    audit(session, "computer_created", scope.user, row.id)
    session.refresh(row)
    return row


@router.put("/{computer_id}", response_model=ComputerResponse)
async def update_computer(
    computer_id: int, data: ComputerUpdate, session: SessionDep, scope: RequestScope
):
    row = ComputerService(session, scope).update_computer(computer_id, data)
    audit(session, "computer_updated", scope.user, row.id)
    session.refresh(row)
    from app.websockets.events import client_events

    await client_events.publish("computer", row.model_dump(mode="json"))
    return row


@router.delete("/{computer_id}", status_code=204)
async def delete_computer(computer_id: int, session: SessionDep, scope: RequestScope):
    ComputerService(session, scope).delete_computer(computer_id)
    await disconnect_device(computer_id)
    audit(session, "computer_deleted", scope.user, computer_id)
    from app.websockets.events import client_events

    await client_events.invalidate(org_id=scope.user.org_id)


@router.post("/{computer_id}/execute", response_model=CommandExecuteResponse)
async def execute_command(
    computer_id: int,
    data: CommandExecuteRequest,
    session: SessionDep,
    scope: RequestScope,
):
    return await ComputerService(session, scope).execute_command(
        computer_id, data.command
    )
