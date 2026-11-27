"""Turtle registration, position, heartbeat, blocks and diagnostic ingestion."""
import asyncio
import json
from contextlib import suppress
from datetime import datetime, timezone
from time import monotonic

from fastapi import APIRouter
from fastapi.websockets import WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.core.config import get_settings
from app.core.database import get_engine
from app.core.logging import get_logger
from app.models.blocks import Block
from app.models.computers import Computer
from app.schemas.block import BlockCreate
from app.schemas.telemetry import LogMessage, PositionMessage, RegisterMessage
from app.services.telemetry_service import append_log, serialize
from app.websockets.events import client_events
from app.websockets.manager import computer_manager

router = APIRouter()
logger = get_logger(__name__)


def update_computer(computer_id: int, data: dict | None = None, *, online=True):
    with Session(get_engine()) as session:
        computer = session.get(Computer, computer_id)
        if computer is None:
            if data is None:
                return None
            computer = Computer(id=computer_id, **data)
        elif data:
            for key, value in data.items():
                setattr(computer, key, value)
        if data:
            # Movement into a previously observed block means it is now empty.
            block = session.exec(select(Block).where(
                Block.x == computer.x, Block.y == computer.y, Block.z == computer.z
            )).first()
            if block:
                session.delete(block)
        computer.online = online
        if online:
            computer.last_online = datetime.now(timezone.utc)
        session.add(computer)
        session.commit()
        session.refresh(computer)
        return serialize(computer)


def save_block(data: dict):
    block_data = BlockCreate.model_validate(data).model_dump()
    with Session(get_engine()) as session:
        coordinates = {key: block_data[key] for key in ("x", "y", "z")}
        if session.exec(select(Computer).filter_by(**coordinates)).first():
            raise ValueError("A computer occupies these block coordinates")
        block = session.exec(select(Block).filter_by(**coordinates)).first()
        if block:
            for key, value in block_data.items():
                setattr(block, key, value)
        else:
            block = Block(**block_data)
        session.add(block)
        session.commit()
        session.refresh(block)
        return serialize(block)


@router.websocket("/computer/ws")
async def computer_websocket_endpoint(websocket: WebSocket, id: int | None = None):
    if id is None or id < 0:
        await websocket.accept()
        await websocket.close(code=1008, reason="Missing or invalid 'id' query parameter")
        return

    previous = computer_manager.get_connection(id)
    await computer_manager.connect(id, websocket)
    deadline = monotonic() + get_settings().heartbeat_timeout
    try:
        if previous is not None:
            with suppress(WebSocketDisconnect, RuntimeError):
                await previous.close(code=1000, reason="Replaced by a new connection")
        computer = update_computer(id)
        if computer:
            await client_events.publish("computer", computer)
        while computer_manager.get_connection(id) is websocket:
            raw = await asyncio.wait_for(websocket.receive_text(), timeout=max(0.01, deadline - monotonic()))
            if computer_manager.get_connection(id) is not websocket:
                break
            try:
                if len(raw) > 16384:
                    raise ValueError("Message exceeds 16 KiB")
                message = json.loads(raw)
                if not isinstance(message, dict) or not isinstance(message.get("data"), dict):
                    raise ValueError("Expected an object with message and data fields")
                kind, data = message.get("message"), message["data"]
                if kind == "register":
                    # 'name' was used by the old Lua client; tolerate it on upgrade.
                    data = {**data, "label": data.get("label", data.get("name", ""))}
                    computer = update_computer(id, RegisterMessage.model_validate(data).model_dump())
                    deadline = monotonic() + get_settings().heartbeat_timeout
                    await websocket.send_json({"message": "registered", "data": computer})
                    await client_events.publish("computer", computer)
                elif kind in ("position", "heartbeat"):
                    position = PositionMessage.model_validate(data).model_dump()
                    with Session(get_engine()) as session:
                        if session.get(Computer, id) is None:
                            raise ValueError("Register before sending telemetry")
                    computer = update_computer(id, position)
                    if kind == "heartbeat":
                        deadline = monotonic() + get_settings().heartbeat_timeout
                        await websocket.send_json({"message": "heartbeat", "data": {"time": computer["last_online"]}})
                    await client_events.publish("computer", computer)
                elif kind == "block":
                    await client_events.publish("block", save_block(data))
                elif kind == "log":
                    with Session(get_engine()) as session:
                        if session.get(Computer, id) is None:
                            raise ValueError("Register before sending logs")
                    entry = LogMessage.model_validate(data)
                    await client_events.publish("log", append_log(id, entry.level, entry.message))
                elif kind == "command":
                    logger.debug("Ignoring legacy command result from computer %s", id)
                else:
                    raise ValueError("Unknown message type")
            except (ValueError, ValidationError, IntegrityError):
                # Invalid packets do not kill a good connection or leak DB details.
                await websocket.send_json({"message": "error", "data": {"message": "Invalid message or conflicting coordinates"}})
    except TimeoutError:
        await websocket.close(code=1001, reason="Heartbeat timeout")
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("Computer %s socket failed", id)
    finally:
        # An old socket must never mark its newer replacement offline.
        removed = await computer_manager.disconnect(id, websocket)
        if removed:
            computer = update_computer(id, online=False)
            if computer:
                await client_events.publish("computer", computer)
