from datetime import datetime
from typing import Union, Annotated

from fastapi import FastAPI, Depends, Path, Body, HTTPException
from fastapi.websockets import WebSocket, WebSocketDisconnect
from sqlmodel import SQLModel, Field, Table, create_engine, Session, select

class Block(SQLModel, Table=True):
    id: int = Field(default=None, primary_key=True)
    x: int
    y: int
    z: int
    name: str
    direction: str | None = None

class Computer(SQLModel, Table=True):
    id: int = Field(default=None, primary_key=True)
    computerLabel: str = Field(default="")
    computerType: str = Field(default="")
    x: int
    y: int
    z: int
    direction: str | None = None
    online: bool = Field(default=False)
    lastOnline: datetime = Field(default=datetime.now())

sqlite_file_name = "database.db"
sqlite_url = f"sqlite:///{sqlite_file_name}"

connect_args = {"check_same_thread": False}
engine = create_engine(sqlite_url, connect_args=connect_args)

def create_db_and_tables():
    SQLModel.metadata.create_all(engine)
def get_session():
    with Session(engine) as session:
        yield session

SessionDep = Annotated[Session, Depends(get_session)]

app = FastAPI()

# Store active WebSocket connections: {computer_id: websocket}
active_computers: dict[int, WebSocket] = {}

@app.on_event("startup")
def on_startup():
    """Create the database and tables"""
    create_db_and_tables()


@app.get("/map/", tags=["map"])
def get_map_data():
    """Get the map data"""
    return map

@app.put("/map/add/", tags=["map"])
def add_block(block: Block):
    """Add a block to the map"""
    return block

@app.delete("/map/remove/", tags=["map"])
def remove_block(block: Block):
    """Remove a block from the map"""
    return block

@app.get("/computers/", tags=["computer"])
def get_computers(session: SessionDep) -> list[Computer]:
    """Get all computers"""
    computers = session.exec(select(Computer)).all()

    return computers

@app.get("/computers/active/", tags=["computer"])
def get_active_computers():
    """Get list of currently connected computer IDs"""
    return {"active_computer_ids": list(active_computers.keys()), "count": len(active_computers)}

@app.put("/computer/{id}/execute/", tags=["computer"])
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

@app.get("/computer/install.lua", tags=["computer"])
def download_installer():
    """Install a computer"""
    return FileResponse(path="install.lua")

@app.websocket("/computer/ws")
async def computer_websocket_endpoint(websocket: WebSocket, id: int):
    await websocket.accept()
    
    # Store the connection
    active_computers[id] = websocket
    print(f"Computer {id} connected. Active computers: {list(active_computers.keys())}")
    
    try:
        while True:
            # Receive data from computer (e.g., status updates, results)
            data = await websocket.receive_text()
            print(f"Computer {id} sent: {data}") 
    except WebSocketDisconnect:
        print(f"Computer {id} disconnected")
    finally:
        # Remove connection when disconnected
        if id in active_computers:
            del active_computers[id]
        print(f"Active computers: {list(active_computers.keys())}")

@app.websocket("/client/ws")
async def client_websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    while True:
        data = await websocket.receive_text()
        print(data)
        await websocket.send_text(f"Message received: {data}")