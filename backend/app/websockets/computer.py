"""WebSocket endpoint for ComputerCraft computer connections."""
from fastapi import APIRouter
from fastapi.websockets import WebSocket, WebSocketDisconnect

from app.websockets.manager import computer_manager
from app.core.logging import get_logger

logger = get_logger(__name__)

router = APIRouter()


@router.websocket("/computer/ws")
async def computer_websocket_endpoint(websocket: WebSocket, id: int):
    """
    WebSocket endpoint for ComputerCraft computers to connect.
    
    Args:
        websocket: The WebSocket connection
        id: The computer's unique ID
    """
    await computer_manager.connect(id, websocket)
    
    try:
        while True:
            # Receive data from computer (e.g., status updates, results)
            data = await websocket.receive_text()
            logger.info(f"Computer {id} sent: {data}")
            
            # TODO: Process computer messages here
            # Could be status updates, command results, errors, etc.
            
    except WebSocketDisconnect:
        logger.info(f"Computer {id} disconnected")
    except Exception as e:
        logger.error(f"Error in computer {id} WebSocket: {e}")
    finally:
        await computer_manager.disconnect(id)