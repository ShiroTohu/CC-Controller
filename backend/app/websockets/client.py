"""WebSocket endpoint for frontend client connections."""
from fastapi import APIRouter
from fastapi.websockets import WebSocket, WebSocketDisconnect

from app.core.logging import get_logger

logger = get_logger(__name__)

router = APIRouter()


@router.websocket("/client/ws")
async def client_websocket_endpoint(websocket: WebSocket):
    """
    WebSocket endpoint for frontend clients to connect.
    
    This can be used for real-time updates, notifications, etc.
    
    Args:
        websocket: The WebSocket connection
    """
    await websocket.accept()
    logger.info("Client connected to WebSocket")
    
    try:
        while True:
            data = await websocket.receive_text()
            logger.debug(f"Client sent: {data}")
            
            # Echo back for now
            await websocket.send_text(f"Message received: {data}")
            
            # TODO: Process client messages here
            # Could be commands to computers, requests for status, etc.
            
    except WebSocketDisconnect:
        logger.info("Client disconnected from WebSocket")
    except Exception as e:
        logger.error(f"Error in client WebSocket: {e}")