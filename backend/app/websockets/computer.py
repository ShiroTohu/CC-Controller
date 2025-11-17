"""WebSocket endpoint for ComputerCraft computer connections."""
from datetime import datetime
from fastapi import APIRouter
from fastapi.websockets import WebSocket, WebSocketDisconnect
from sqlmodel import Session

from app.websockets.manager import computer_manager
from app.core.logging import get_logger
from app.core.database import engine
from app.models.computers import Computer

logger = get_logger(__name__)

router = APIRouter()

MESSAGE_HANDLERS = {}

def message_handler(msg_type: str):
    """Decorator to register a message handler for a specific message type."""
    def decorator(func):
        MESSAGE_HANDLERS[msg_type] = func
        return func
    return decorator

@message_handler("register")
def handle_register(computer_id: int, data: dict):
    pass

@message_handler("block")
def handle_block(computer_id: int, data: dict):
    pass

@message_handler("command")
def handle_command(computer_id: int, data: dict):
    pass

@router.websocket("/computer/ws")
async def computer_websocket_endpoint(websocket: WebSocket, id: int):
    """
    WebSocket endpoint for ComputerCraft computers to connect.
    
    Args:
        websocket: The WebSocket connection
        id: The computer's unique ID
    """
    await computer_manager.connect(id, websocket)
    
    # Update database: mark computer as online
    with Session(engine) as session:
        computer = session.get(Computer, id)
        if computer:
            computer.online = True
            computer.last_online = datetime.now()
            session.add(computer)
            session.commit()
            logger.info(f"Computer {id} marked as online in database")
        else:
            logger.warning(f"Computer {id} connected but not found in database")
    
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
        
        # Update database: mark computer as offline
        with Session(engine) as session:
            computer = session.get(Computer, id)
            if computer:
                computer.online = False
                session.add(computer)
                session.commit()
                logger.info(f"Computer {id} marked as offline in database")
            else:
                logger.warning(f"Computer {id} disconnected but not found in database")