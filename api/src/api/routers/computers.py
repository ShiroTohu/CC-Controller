from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Body, FileResponse
from sqlmodel import select
from api.main import SessionDep, Computer, active_computers

router = APIRouter()

@router.get("/computers/", tags=["computer"])
def get_computers(session: SessionDep) -> list[Computer]:
    """Get all computers"""
    computers = session.exec(select(Computer)).all()

    return computers

@router.get("/computers/active/", tags=["computer"])
def get_active_computers():
    """Get list of currently connected computer IDs"""
    return {"active_computer_ids": list(active_computers.keys()), "count": len(active_computers)}

@router.put("/computer/{id}/execute/", tags=["computer"])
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
@router.get("/computer/install.lua", tags=["computer"])
def download_installer():
    """Install a computer"""
    return FileResponse(path="install.lua")

