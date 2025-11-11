from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Body
from fastapi.responses import FileResponse

from sqlmodel import select

from app.dependencies import SessionDep
from app.models.computers import Computer
from app.websockets.computer import active_computers

router = APIRouter(
    prefix="/computers",
    tags=["computers"]
)

@router.get("/")
def get_computers(session: SessionDep) -> list[Computer]:
    """Get all computers"""
    computers = session.exec(select(Computer)).all()

    return computers

@router.get("/active/")
def get_active_computers():
    """Get list of currently connected computer IDs"""
    return {"active_computer_ids": list(active_computers.keys()), "count": len(active_computers)}

@router.put("/{id}/execute/")
async def execute(
    id: Annotated[int, Path(title="The ID of the computer to run the command on")],
    command: Annotated[str, Body(title="The command to run on the computer")]
):
    # Check if computer is connected
    if id not in active_computers:
        raise HTTPException(status_code=404, detail=f"Computer {id} is not connected")
    
    # Send command to the computer
    websocket = active_computers[id]
    try:
        await websocket.send_text(command)
        return {"status": "success", "computer_id": id, "command": command}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to send command: {str(e)}")

# TODO: Possibly change the slugs to computer installer
@router.get("/install.lua")
def download_installer():
    """Install a computer"""
    return FileResponse(path="install.lua")

