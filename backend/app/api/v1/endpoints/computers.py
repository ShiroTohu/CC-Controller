import asyncio
from fastapi import APIRouter, HTTPException, Query, Response
from starlette.concurrency import run_in_threadpool
from app.core.database import SessionDep
from app.core.rate_limits import rate_limits
from app.core.security import audit
from app.models.exploration import ExplorationJob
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
from app.services.build_runtime import pause_build_for_manual
from app.services.pathfinding_jobs import STOPPED, assigned_job, startable_job
from app.services.server_exploration import confirm_idle_pause
from app.schemas.program import (
    ProgramRequest,
    ProgramResponse,
    BatchProgramRequest,
    BatchProgramResponse,
    BatchControllerUpdateResponse,
    ComputerSelection,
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
from app.schemas.telemetry import AutoRefuelRequest, EquipmentEquipRequest, EquipmentLockRequest
from app.websockets.manager import computer_manager
from app.schemas.manual_control import ManualRequest
from app.schemas.route import RouteRequest
from app.schemas.gps import GPSLayout, GPSRotationRequest
from app.schemas.mining_scan import ManualScanRequest, ManualScanSummary
from app.schemas.terminal import TerminalRequest, TerminalResult
from app.services.mining_scan import manual_geo_scan

router = APIRouter(prefix="/computers", tags=["computers"])


def owned_turtle_for_setting(
    computer_id: int, session: SessionDep, scope: RequestScope, setting: str
):
    turtle = ComputerService(session, scope).get_computer_by_id(computer_id)
    if turtle is None or turtle.type != "turtle":
        raise HTTPException(404, "Turtle not found")
    if turtle.owner_id != scope.user.id:
        raise HTTPException(403, f"Only the turtle owner can change its {setting}")
    rate_limits.consume((f"{setting}-user", scope.user.id), 30, burst=4)
    return turtle


@router.post("/{computer_id}/equipment-lock")
async def set_equipment_lock(
    computer_id: int,
    data: EquipmentLockRequest,
    session: SessionDep,
    scope: RequestScope,
):
    turtle = owned_turtle_for_setting(computer_id, session, scope, "equipment")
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
    turtle = owned_turtle_for_setting(computer_id, session, scope, "equipment")
    computer_manager.require_unreserved(turtle.id)
    await computer_manager.request_equipment_equip(turtle.id, data)
    return {"side": data.side, "item": data.item}


@router.post("/{computer_id}/auto-refuel")
async def set_auto_refuel(
    computer_id: int,
    data: AutoRefuelRequest,
    session: SessionDep,
    scope: RequestScope,
):
    turtle = owned_turtle_for_setting(computer_id, session, scope, "auto-refuel setting")
    await computer_manager.request_auto_refuel(turtle.id, data.enabled)
    return {"enabled": data.enabled}


@router.post("/{computer_id}/gps-rotation")
async def configure_gps_rotation(
    computer_id: int, data: GPSRotationRequest, session: SessionDep, scope: RequestScope
):
    from app.models.gps_host import GPSHost, GPSSetup
    from app.services.gps_setup import submit_rotation, desired_config
    from app.services.telemetry_service import serialize_computer
    from app.websockets.events import client_events

    row = ComputerService(session, scope).get_computer_by_id(computer_id)
    if row is None:
        raise HTTPException(404, "GPS host not found")
    if row.owner_id != scope.user.id:
        raise HTTPException(403, "Only the GPS owner can change rotation")
    host = session.get(GPSHost, row.id)
    setup = session.get(GPSSetup, host.setup_id) if host and host.setup_id else None
    if not setup or row.type != "gps":
        raise HTTPException(409, "This host has no managed GPS setup")
    if data.expected_revision != setup.revision:
        raise HTTPException(409, "GPS configuration changed; refresh the preview")
    rate_limits.consume(("gps-rotation", scope.user.id), 12, burst=2)
    hosts = submit_rotation(session, setup, data.rotation)
    audit(session, "gps_rotation_submitted", scope.user, row.id)
    for computer, _ in hosts:
        await client_events.publish("computer", serialize_computer(session, computer))
        socket = computer_manager.get_connection(computer.id)
        if socket:
            try:
                await socket.send_json(
                    {
                        "message": "gps_config",
                        "data": desired_config(session, computer.id),
                    }
                )
            except Exception:
                pass  # Reconnection/heartbeats deliver the saved desired config.
    return {"revision": setup.revision, "rotation": setup.rotation}


@router.post("/{computer_id}/gps-layout")
async def assign_gps_layout(
    computer_id: int, data: GPSLayout, session: SessionDep, scope: RequestScope
):
    from app.models.gps_host import GPSHost
    from app.services.telemetry_service import serialize_computer

    row = ComputerService(session, scope).get_computer_by_id(computer_id)
    if row is None:
        raise HTTPException(404, "GPS host not found")
    if row.owner_id != scope.user.id:
        raise HTTPException(403, "Only the GPS host owner can assign its constellation")
    if row.type != "gps" or any(
        getattr(row, axis) != value for axis, value in data.position().items()
    ):
        raise HTTPException(
            409, "GPS host position does not match that role and center"
        )
    rate_limits.consume(("gps-layout-user", scope.user.id), 30, burst=8)
    layout = session.get(GPSHost, row.id) or GPSHost(
        computer_id=row.id,
        center_x=data.center.x,
        center_y=data.center.y,
        center_z=data.center.z,
        role=data.role,
    )
    layout.center_x, layout.center_y, layout.center_z = (
        data.center.x,
        data.center.y,
        data.center.z,
    )
    layout.role = data.role
    layout.rotation = data.rotation
    session.add(layout)
    session.commit()
    audit(session, "gps_constellation_assigned", scope.user, row.id)
    result = serialize_computer(session, row)
    from app.websockets.events import client_events

    await client_events.publish("computer", result)
    return result


def require_update_device(session, scope, computer_id):
    row = ComputerService(session, scope).get_computer_by_id(computer_id)
    if row is None:
        raise HTTPException(404, "Turtle not found")
    if row.owner_id != scope.user.id:
        raise HTTPException(403, "Only the device owner can update its software")
    if row.type not in {"turtle", "gps"}:
        raise HTTPException(
            409, "Controller updates are only supported on turtles and GPS hosts"
        )
    return row


@router.post("/{computer_id}/update")
async def update_controller(computer_id: int, session: SessionDep, scope: RequestScope):
    row = require_update_device(session, scope, computer_id)
    rate_limits.consume(("controller-update-user", scope.user.id), 20, burst=4)
    rate_limits.consume(("controller-update-device", row.id), 6, burst=1)
    audit(session, "controller_update_requested", scope.user, row.id)
    return await computer_manager.request_program(row.id, "update")


@router.post("/update-batch", response_model=BatchControllerUpdateResponse)
async def update_controller_batch(
    data: ComputerSelection, session: SessionDep, scope: RequestScope
):
    # Validate the selection before delivering any commands. A batch uses one
    # user rate-limit slot; each device still has its own independent limit.
    ids = [
        require_update_device(session, scope, computer_id).id
        for computer_id in data.computer_ids
    ]
    rate_limits.consume(("controller-update-user", scope.user.id), 20, burst=4)
    gate = asyncio.Semaphore(4)

    async def deliver(computer_id):
        async with gate:
            try:
                rate_limits.consume(("controller-update-device", computer_id), 6, burst=1)
                audit(session, "controller_update_requested", scope.user, computer_id)
                return await computer_manager.request_program(computer_id, "update")
            except HTTPException as error:
                return {
                    "computer_id": computer_id,
                    "status": "error",
                    "detail": str(error.detail),
                    "status_code": error.status_code,
                    "retry_after": (error.headers or {}).get("Retry-After"),
                }

    return {"results": await asyncio.gather(*(deliver(computer_id) for computer_id in ids))}


@router.post("/{computer_id}/route-preview")
def preview_route(
    computer_id: int, data: RouteRequest, session: SessionDep, scope: RequestScope
):
    from app.core.config import get_settings
    from app.services.exploration_planner import (
        PlanningLimit,
        search,
        coordinates,
    )

    row = ComputerService(session, scope).get_computer_by_id(computer_id)
    if row is None:
        raise HTTPException(404, "Turtle not found")
    if row.owner_id != scope.user.id and not scope.org.share_control:
        raise HTTPException(403, "Turtle control is not shared")
    if row.type != "turtle":
        raise HTTPException(409, "Select a turtle to create a route")
    rate_limits.consume(("route-preview-user", scope.user.id), 120, burst=12)
    start = (row.x, row.y, row.z)
    from app.services.route_planner import RouteWorld

    world = RouteWorld(
        session,
        scope,
        row.id,
        start,
        get_settings(),
        blocked=[(p.x, p.y, p.z) for p in data.blocked],
    )
    path = [start]
    try:
        for waypoint in data.waypoints:
            segment = search(world, path[-1], (waypoint.x, waypoint.y, waypoint.z))
            if segment is None:
                raise HTTPException(
                    409,
                    "No route around known obstacles; move the waypoint or clear the obstruction",
                )
            path.extend(segment)
            if len(path) > 2048:
                raise HTTPException(422, "Route exceeds 2,048 cells")
        unknown = [world.known(cell) is None for cell in path]
    except PlanningLimit:
        raise HTTPException(409, "Route planning limit reached; use closer waypoints")
    return {
        "path": [coordinates(cell) for cell in path],
        "unknown": unknown,
        "direction": row.direction,
    }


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
    if data.action == "calibrate":
        audit(session, "position_correction_requested", scope.user, row.id)
    if data.action == "begin":
        if computer_manager.terminal.active(row.id):
            raise HTTPException(409, "Wait for the terminal command to finish")
        pause_for_manual(row.id, row.org_id)
        pause_build_for_manual(row.id, row.org_id)
    return await computer_manager.manual.request(row.id, scope.user.id, data)


@router.post("/{computer_id}/geo-scan", response_model=ManualScanSummary)
async def scan_with_geo_scanner(
    computer_id: int, scope: RequestScope, data: ManualScanRequest | None = None
):
    return await manual_geo_scan(scope, computer_id, data.session_id if data else None)


async def send_explorer_control(session, row, action, pathfinding_job_id=None):
    computer_id, org_id = row.id, row.org_id
    run = None
    if action == "start":
        computer_manager.require_unreserved(computer_id)
        startable_job(session, row, pathfinding_job_id)
    else:
        if pathfinding_job_id is not None:
            assigned_job(session, row, pathfinding_job_id)
        exploration = session.get(ExplorationJob, computer_id, populate_existing=True)
        if (
            exploration is not None
            and exploration.pathfinding_job_id is not None
            and exploration.status not in STOPPED
        ):
            run = exploration.run
    result = await computer_manager.request_program(computer_id, action)
    if run is not None and result["status"] == "idle":
        await run_in_threadpool(confirm_idle_pause, computer_id, org_id, run)
    return result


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

    async def deliver(row):
        computer_id = row.id
        async with gate:
            try:
                return await send_explorer_control(session, row, data.action)
            except HTTPException as error:
                return {
                    "computer_id": computer_id,
                    "status": "error",
                    "detail": str(error.detail),
                    "status_code": error.status_code,
                }

    results = await asyncio.gather(*(deliver(row) for row in rows))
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


@router.post("/{computer_id}/terminal", response_model=TerminalResult)
async def run_terminal_command(
    computer_id: int,
    data: TerminalRequest,
    session: SessionDep,
    scope: RequestScope,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    turtle = ComputerService(session, scope).get_computer_by_id(computer_id)
    if turtle is None or turtle.type != "turtle":
        raise HTTPException(404, "Turtle not found")
    if turtle.owner_id != scope.user.id:
        raise HTTPException(403, "Only the turtle owner can use Terminal")
    rate_limits.consume(("terminal-user", scope.user.id), 30, burst=5)
    rate_limits.consume(("terminal-device", turtle.id), 30, burst=5)
    audit(session, "terminal_command_requested", scope.user, turtle.id)
    result = await computer_manager.terminal.request(turtle.id, data.command)
    session.expire_all()
    turtle = ComputerService(session, scope).get_computer_by_id(computer_id)
    if turtle is None or turtle.owner_id != scope.user.id:
        raise HTTPException(403, "Turtle access changed before the command returned")
    return result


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
        response = await send_explorer_control(
            session, row, data.action, data.pathfinding_job_id
        )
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
    from app.services.telemetry_service import serialize_computer
    from app.websockets.events import client_events

    await client_events.publish("computer", serialize_computer(session, row))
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
