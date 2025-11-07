from datetime import datetime
from typing import Union, Annotated

from fastapi import FastAPI, Depends, Path
from fastapi.websockets import WebSocket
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

@app.on_event("startup")
def on_startup():
    create_db_and_tables()


@app.get("map/", tags=["map"])
def get_map_data():
    return map

@app.put("map/add/", tags=["map"])
def add_block(block: Block):
    return block

@app.delete("map/remove/", tags=["map"])
def remove_block(block: Block):
    return block

@app.get("computers/", tags=["computer"])
def get_computers(session: SessionDep) -> list[Computer]:
    computers = session.exec(select(Computer)).all()

    return computers

@app.put("computer/{id}/execute/", tags=["computer"])
def execute(id: Annotated[int, Path(title="The ID of the computer to run the command on")]):
    return id

@app.websocket("computer/ws")
async def websocket_endpoint(websocket: WebSocket, id: int):
    await websocket.accept()
    while True:
        data = await websocket.receive_text()
        await websocket.send_text(f"Message received: {data}")

@app.websocket("client/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    while True:
        data = await websocket.receive_text()
        await websocket.send_text(f"Message received: {data}")