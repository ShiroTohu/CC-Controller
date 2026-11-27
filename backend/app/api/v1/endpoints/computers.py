"""Computer API endpoints."""
from typing import Annotated
from fastapi import APIRouter, HTTPException, Path, Query, status

from app.core.database import SessionDep
from app.services.computer_service import ComputerService
from app.services.telemetry_service import recent_logs
from app.schemas.computer import (
    ComputerCreate,
    ComputerUpdate,
    ComputerResponse,
    CommandExecuteRequest,
    CommandExecuteResponse
)

router = APIRouter(prefix="/computers", tags=["computers"])


@router.get("/", response_model=list[ComputerResponse])
def get_computers(session: SessionDep):
    """Get all registered computers."""
    service = ComputerService(session)
    return service.get_all_computers()


@router.get("/active/", response_model=list[ComputerResponse])
def get_active_computers(session: SessionDep):
    """Get only currently connected computers."""
    service = ComputerService(session)
    return service.get_active_computers()


@router.get("/stats/")
def get_connection_stats(session: SessionDep):
    """Get statistics about computer connections."""
    service = ComputerService(session)
    return service.get_connection_stats()


@router.get("/{computer_id}", response_model=ComputerResponse)
def get_computer(computer_id: int, session: SessionDep):
    """Get a specific computer by ID."""
    service = ComputerService(session)
    computer = service.get_computer_by_id(computer_id)
    
    if not computer:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Computer {computer_id} not found"
        )
    
    return computer


@router.get("/{computer_id}/logs")
def get_computer_logs(computer_id: int, session: SessionDep, limit: int = Query(default=200, ge=1, le=500)):
    """Recent server-timestamped diagnostics, oldest first."""
    if not ComputerService(session).get_computer_by_id(computer_id):
        raise HTTPException(status_code=404, detail="Computer not found")
    return recent_logs(session, computer_id, limit)


@router.post("/", response_model=ComputerResponse, status_code=status.HTTP_201_CREATED)
def create_computer(computer_data: ComputerCreate, session: SessionDep):
    """Register a new computer."""
    service = ComputerService(session)
    return service.create_computer(computer_data)


@router.put("/{computer_id}", response_model=ComputerResponse)
def update_computer(computer_id: int, computer_data: ComputerUpdate, session: SessionDep):
    """Update a computer's information."""
    service = ComputerService(session)
    return service.update_computer(computer_id, computer_data)


@router.delete("/{computer_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_computer(computer_id: int, session: SessionDep):
    """Delete a computer."""
    service = ComputerService(session)
    service.delete_computer(computer_id)
    return None


@router.post("/{computer_id}/execute", response_model=CommandExecuteResponse)
async def execute_command(
    computer_id: Annotated[int, Path(description="The ID of the computer to run the command on")],
    request: CommandExecuteRequest,
    session: SessionDep
):
    """Execute a Lua command on a computer."""
    service = ComputerService(session)
    result = await service.execute_command(computer_id, request.command)
    return result
