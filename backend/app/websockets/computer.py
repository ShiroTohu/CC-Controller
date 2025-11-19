"""WebSocket endpoint for ComputerCraft computer connections."""
import json
from datetime import datetime
from fastapi import APIRouter
from fastapi.websockets import WebSocket, WebSocketDisconnect
from sqlmodel import Session, select

from app.websockets.manager import computer_manager
from app.core.logging import get_logger
from app.core.database import get_engine
from app.models.computers import Computer
from app.models.blocks import Block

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
    """Handle computer connection - create or update computer in database."""

    with Session(get_engine()) as session:
        instance = session.get(Computer, computer_id)
        if instance is not None:
            return instance
        else:
            # Get coordinates from data
            x = data.get("x", 0)
            y = data.get("y", 0)
            z = data.get("z", 0)
            
            # Check if a block already exists at these coordinates
            existing_block = session.exec(
                select(Block).where(
                    Block.x == x,
                    Block.y == y,
                    Block.z == z
                )
            ).first()
            
            if existing_block:
                logger.error(
                    f"Cannot register computer {computer_id}: Block already exists at "
                    f"coordinates ({x}, {y}, {z})"
                )
                return None
            
            computer = Computer(
                id=computer_id,
                label=data.get("label", ""),
                type=data.get("type", "computer"),
                x=x,
                y=y,
                z=z,
                direction=data.get("direction"),
            )
            session.add(computer)
            session.commit()
            logger.info(f"Computer {computer_id} created in database")
            return computer


@message_handler("block")
def handle_block(computer_id: int, data: dict):
    """Handle block data from computer."""

@message_handler("command")
def handle_command(computer_id: int, data: dict):
    pass

@router.websocket("/computer/ws")
async def computer_websocket_endpoint(websocket: WebSocket, id: int = None):
    """
    WebSocket endpoint for ComputerCraft computers to connect.

    Args:
        websocket: The WebSocket connection
        id: The computer's unique ID (required)
    """
    # id is required
    if id is None:
        logger.warning("WebSocket connection attempted without 'id' parameter")
        await websocket.accept()
        await websocket.close(code=1008, reason="Missing required 'id' query parameter")
        return

    await computer_manager.connect(id, websocket)

    # Update database: mark computer as online
    with Session(get_engine()) as session:
        computer = session.get(Computer, id)
        if computer:
            # TODO: the attributes added here are wrong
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

            message = json.loads(data)
            message_type = message.get("message")
            message_data = message.get("data")
            if message_type in MESSAGE_HANDLERS:
                MESSAGE_HANDLERS[message_type](id, message_data)
            else:
                logger.warning(f"Computer {id} sent unknown message type: {message_type}")

    except WebSocketDisconnect:
        logger.info(f"Computer {id} disconnected")
    except Exception as e:
        logger.error(f"Error in computer {id} WebSocket: {e}")
    finally:
        await computer_manager.disconnect(id)

        # Update database: mark computer as offline
        with Session(get_engine()) as session:
            computer = session.get(Computer, id)
            if computer:
                computer.online = False
                session.add(computer)
                session.commit()
                logger.info(f"Computer {id} marked as offline in database")
            else:
                logger.warning(f"Computer {id} disconnected but not found in database")