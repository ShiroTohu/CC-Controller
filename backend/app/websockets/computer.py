from fastapi import APIRouter
from fastapi.websockets import WebSocket, WebSocketDisconnect

router = APIRouter()

active_computers: dict[int, WebSocket] = {}

@router.websocket("/computer/ws")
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