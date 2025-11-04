from typing import Union

from fastapi import FastAPI
from pydantic import BaseModel
from fastapi.websockets import WebSocket

tags_metadata = [
    {
        "name": "Map",
        "description": "Map operations",
    },
    {
        "name": "Computer",
        "description": "Computer operations",
    },
    {
        "name": "Turtle",
        "description": "Turtle operations",
    },
]

app = FastAPI(tags_metadata=tags_metadata)

class Map(BaseModel):
    block: str
    x: int
    y: int
    z: int
    direction: str


@app.get("map/", tags=["Map"])
def get_map_data(map: Map):
    return map

@app.post("block/", tags=["Map"])
def place_block(map: Map):
    return map

@app.get(f"computer/{id}", tags=["Computer"])
def get_computer(id: int):
    return {"id": id}

@app.post(f"computer/{id}/shutdown/", tags=["Computer"])
def shutdown(id: int):
    return {"id": id}

@app.post(f"computer/{id}/reboot/", tags=["Computer"])
def reboot(id: int):
    return {"id": id}

@app.post(f"computer/{id}/execute", tags=["Computer"])
def execute(id: int, command: str):
    return {"id": id, "command": command}

@app.get(f"computer/", tags=["Computer"])
def get_computers():
    return {"computers": []}

@app.get(f"computer/{id}/coordinates/", tags=["Computer"])
def get_coordinates(id: int):
    return {"id": id}


@app.get(f"turtle/", tags=["Turtle"])
def get_turtles():
    return {"turtles": []}

@app.post(f"turtle/{id}/move/", tags=["Turtle"])
def move(id: int, direction: str): 
    return {"id": id, "direction": direction}

@app.post(f"turtle/{id}/place/", tags=["Turtle"])
def place_block(id: int, block: str):
    return {"id": id, "block": block}

@app.post(f"turtle/{id}/dig/", tags=["Turtle"])
def dig(id: int):
    return {"id": id}

@app.post(f"turtle/{id}/suck/", tags=["Turtle"])
def suck(id: int):
    return {"id": id}

@app.post(f"turtle/{id}/drop/", tags=["Turtle"])
def drop(id: int):
    return {"id": id}

@app.post(f"turtle/{id}/pickup/", tags=["Turtle"])
def pickup(id: int):
    return {"id": id}

@app.post(f"turtle/{id}/inspect/", tags=["Turtle"])
def inspect(id: int):
    return {"id": id}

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