from fastapi import APIRouter
from fastapi.websockets import WebSocket

router = APIRouter()

@router.websocket("/client/ws")
async def client_websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    while True:
        data = await websocket.receive_text()
        print(data)
        await websocket.send_text(f"Message received: {data}")