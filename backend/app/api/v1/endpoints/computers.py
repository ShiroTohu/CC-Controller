from fastapi import APIRouter, HTTPException, Query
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

router = APIRouter(prefix="/computers", tags=["computers"])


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
