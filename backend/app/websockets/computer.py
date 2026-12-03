"""Turtle registration, position, heartbeat, blocks and diagnostic ingestion."""

import asyncio
import json
from contextlib import suppress
from datetime import datetime, timezone
from time import monotonic

from fastapi import APIRouter, HTTPException
from fastapi.websockets import WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.core.config import get_settings
from app.core.database import get_engine
from app.core.logging import get_logger
from app.core.observability import observed
from app.schemas.program import ProgramResultMessage
from app.schemas.filesystem import DirectoryResult, FileChunk, FileEditResult
from app.models.blocks import Block
from app.models.computers import Computer
from app.services.observations import store_observations
from app.schemas.block import BlockCreate
from app.schemas.telemetry import LogMessage, RegisterMessage, TurtleTelemetry
from app.services.telemetry_service import append_log, serialize, serialize_computer
from app.websockets.events import client_events
from app.websockets.manager import computer_manager
from app.schemas.manual_control import ManualResult
from app.schemas.mining import MineTick
from app.schemas.mining_scan import StationaryScanResult
from app.core.rate_limits import MANUAL_FRAME_LIMIT, rate_limits
from app.core.security import audit, policy
from app.services.device_service import (
    authenticate_device,
    ingestion_limit,
)
from app.services.mine_runtime import mine_tick, reset_mine_connection

router = APIRouter()
logger = get_logger(__name__)


def take_turtle_items(data: dict) -> dict:
    items = {
        key: data.pop(key, None)
        for key in ("inventory", "equipped", "equipment_locks", "equipment_equip")
    }
    return {key: value for key, value in items.items() if value is not None}


@observed("telemetry.computer.update", trace_span=False)
def update_computer(computer_id: int, data: dict | None = None, *, online=True):
    # Timing is transient live telemetry, not a new database column. Old clients
    # and reconnect snapshots remain compatible without an animation hint.
    turn_duration_ms = data.get("turn_duration_ms") if data else None
    data = (
        {
            key: value
            for key, value in data.items()
            if key
            not in {
                "turn_duration_ms",
                "program_status",
                "program_control",
                "manual_control",
                "mining_control",
                "stationary_scan",
                "stationary_scan_runs",
                "filesystem",
                "file_read",
                "file_edit",
                "game_time",
            }
        }
        if data
        else data
    )
    with Session(get_engine()) as session:
        computer = session.get(Computer, computer_id)
        if computer is None:
            return None
        if data:
            for key, value in data.items():
                setattr(computer, key, value)
        if data:
            # Movement into a previously observed block means it is now empty.
            block = session.exec(
                select(Block).filter_by(
                    **{
                        key: getattr(computer, key)
                        for key in (
                            "org_id",
                            "owner_id",
                            "world_id",
                            "dimension",
                            "x",
                            "y",
                            "z",
                        )
                    }
                )
            ).first()
            if block:
                session.delete(block)
        computer.online = online
        if online:
            computer.last_online = datetime.now(timezone.utc)
        session.add(computer)
        session.commit()
        session.refresh(computer)
        result = serialize_computer(session, computer)
        if turn_duration_ms is not None:
            result["turn_duration_ms"] = turn_duration_ms
        return result


@observed("telemetry.block.store", trace_span=False)
def save_block(data: dict, computer: Computer):
    blocks = save_observations([BlockCreate.model_validate(data)], computer)
    return blocks[0] if blocks else None


def save_observations(observations, computer, *, skip_occupied=False):
    with Session(get_engine()) as session:
        blocks = [
            serialize(block)
            for block in store_observations(
                session, computer, observations, skip_occupied=skip_occupied
            )
        ]
        session.commit()
        return blocks


@router.websocket("/computer/ws")
async def computer_websocket_endpoint(websocket: WebSocket):
    try:
        rate_limits.consume(
            (
                "device-connect-ip",
                websocket.client.host if websocket.client else "unknown",
            ),
            60,
        )
        with Session(get_engine()) as session:
            computer, owner = authenticate_device(
                session, websocket.headers.get("authorization")
            )
            id = computer.id
    except HTTPException as error:
        await websocket.accept()
        if error.status_code == 429:
            await websocket.send_json(
                {
                    "message": "throttled",
                    "data": {"kind": "connection", "retry_after": 60},
                }
            )
            await websocket.close(code=1013)
            return
        await websocket.send_json({"message": "enrollment_required", "data": {}})
        await websocket.close(code=4401, reason="Enrollment required")
        return

    previous = computer_manager.get_connection(id)
    await computer_manager.connect(id, websocket)
    deadline = monotonic() + get_settings().heartbeat_timeout
    try:
        reset_mine_connection(id, computer.org_id)
        if previous is not None:
            with Session(get_engine()) as session:
                audit(session, "device_connection_replaced", owner, id)
            with suppress(WebSocketDisconnect, RuntimeError):
                await previous.close(code=1000, reason="Replaced by a new connection")
        computer = update_computer(id)
        failures = 0
        while computer_manager.get_connection(id) is websocket:
            raw = await asyncio.wait_for(
                websocket.receive_text(), timeout=max(0.01, deadline - monotonic())
            )
            if computer_manager.get_connection(id) is not websocket:
                break
            try:
                kind = "frame"
                if len(raw.encode("utf-8")) > 16384:
                    raise ValueError("Message exceeds 16 KiB")
                frame_budget = (
                    MANUAL_FRAME_LIMIT if computer_manager.manual.active(id) else 1000
                )
                rate_limits.consume(("device-frames", id), frame_budget, burst=100)
                with Session(get_engine()) as session:
                    device, owner = authenticate_device(
                        session, websocket.headers.get("authorization")
                    )
                message = json.loads(raw)
                if not isinstance(message, dict) or not isinstance(
                    message.get("data"), dict
                ):
                    raise ValueError("Expected an object with message and data fields")
                kind, data = message.get("message"), message["data"]
                with Session(get_engine()) as session:
                    ingestion_limit(session, device, kind)
                if kind == "register":
                    # 'name' was used by the old Lua client; tolerate it on upgrade.
                    data = {**data, "label": data.get("label", data.get("name", ""))}
                    registration = RegisterMessage.model_validate(data)
                    if computer_manager.supports_mining(id):
                        reset_mine_connection(id, device.org_id)
                    computer_manager.set_mining_capability(
                        id, websocket, registration.type == "turtle" and registration.mining_control == 1
                    )
                    computer_manager.manual.set_supported(
                        id, websocket, registration.manual_control == 1
                    )
                    computer_manager.stationary_scan.register(
                        id,
                        websocket,
                        registration.type == "turtle" and registration.stationary_scan == 1,
                        registration.stationary_scan_runs == 1,
                    )
                    computer_manager.set_file_read(
                        id, websocket, registration.file_read == 1
                    )
                    computer_manager.set_file_edit(
                        id, websocket, registration.file_edit == 1
                    )
                    computer_manager.set_filesystem(
                        id, websocket, registration.filesystem == 1
                    )
                    computer_manager.set_game_time(
                        id, websocket, registration.game_time
                    )
                    computer_manager.set_program_info(
                        id,
                        websocket,
                        supported=registration.program_control == 1,
                        status=registration.program_status,
                    )
                    data = registration.model_dump()
                    items = take_turtle_items(data)
                    computer_manager.set_turtle_items(
                        id,
                        websocket,
                        items if registration.type == "turtle" else {},
                        replace=True,
                    )
                    computer = update_computer(id, data)
                    deadline = monotonic() + get_settings().heartbeat_timeout
                    with Session(get_engine()) as session:
                        block_limit = policy(session).blocks_per_minute
                    await websocket.send_json(
                        {
                            "message": "registered",
                            "data": computer,
                            "limits": {
                                "blocks_per_minute": block_limit,
                                "logs_per_minute": 120,
                                "mining": 1 if computer_manager.supports_mining(id) else 0,
                            },
                        }
                    )
                    await client_events.publish("computer", computer)
                elif kind in ("position", "heartbeat"):
                    position = TurtleTelemetry.model_validate(data).model_dump()
                    items = take_turtle_items(position)
                    if device.type == "turtle":
                        computer_manager.set_turtle_items(id, websocket, items)
                    computer_manager.set_game_time(
                        id, websocket, position.get("game_time")
                    )
                    computer_manager.set_program_info(
                        id, websocket, status=position.get("program_status")
                    )
                    with Session(get_engine()) as session:
                        if session.get(Computer, id) is None:
                            raise ValueError("Register before sending telemetry")
                    computer = update_computer(id, position)
                    computer_manager.stationary_scan.observe_pose(id, websocket, position)
                    if kind == "heartbeat":
                        deadline = monotonic() + get_settings().heartbeat_timeout
                        await websocket.send_json(
                            {
                                "message": "heartbeat",
                                "data": {"time": computer["last_online"]},
                            }
                        )
                    await client_events.publish("computer", computer)
                elif kind == "file_result":
                    computer_manager.acknowledge_file(
                        id, websocket, FileChunk.model_validate(data)
                    )
                elif kind == "file_edit_result":
                    computer_manager.acknowledge_file_edit(
                        id, websocket, FileEditResult.model_validate(data)
                    )
                elif kind == "directory_result":
                    result = DirectoryResult.model_validate(data)
                    computer_manager.acknowledge_directory(id, websocket, result)
                elif kind == "manual_result":
                    result = ManualResult.model_validate(data)
                    if computer_manager.manual.accepts(id, websocket, result):
                        if result.position is not None:
                            computer = update_computer(
                                id, result.position.model_dump(exclude_unset=True)
                            )
                            await client_events.publish("computer", computer)
                        computer_manager.manual.acknowledge(id, websocket, result)
                elif kind == "program_result":
                    result = ProgramResultMessage.model_validate(data)
                    computer_manager.acknowledge_program(
                        id, websocket, result.request_id, result.status
                    )
                elif kind == "stationary_scan_result":
                    computer_manager.stationary_scan.acknowledge(
                        id, websocket, StationaryScanResult.model_validate(data)
                    )
                elif kind == "mine_tick":
                    if not computer_manager.supports_mining(id):
                        raise ValueError("Register mining capability first")
                    tick = MineTick.model_validate(data)
                    computer_manager.set_mining_snapshot(id, websocket, tick)
                    response, observations = mine_tick(
                        device, tick, executor_idle=computer_manager.mining_executor_idle(id)
                    )
                    await websocket.send_json({"message": "mine_state", "data": response})
                    await client_events.publish_batch("block", observations)
                elif kind == "block":
                    block = await run_in_threadpool(save_block, data, device)
                    if block is not None:
                        await client_events.publish("block", block)
                elif kind == "log":
                    with Session(get_engine()) as session:
                        if session.get(Computer, id) is None:
                            raise ValueError("Register before sending logs")
                    entry = LogMessage.model_validate(data)
                    await client_events.publish(
                        "log", append_log(id, entry.level, entry.message)
                    )
                elif kind == "command":
                    logger.debug("Ignoring legacy command result from computer %s", id)
                else:
                    raise ValueError("Unknown message type")
            except HTTPException as error:
                if error.status_code == 401:
                    await websocket.send_json(
                        {"message": "enrollment_required", "data": {}}
                    )
                    await websocket.close(code=4401)
                    break
                if (
                    error.status_code == 409
                    and "storage quota" in str(error.detail).lower()
                ):
                    await websocket.send_json(
                        {
                            "message": "throttled",
                            "data": {"kind": "block", "retry_after": 3600},
                        }
                    )
                elif error.status_code == 429:
                    failures += 1
                    await websocket.send_json(
                        {
                            "message": "throttled",
                            "data": {
                                "kind": kind,
                                "retry_after": int(
                                    (error.headers or {}).get("Retry-After", "60")
                                ),
                            },
                        }
                    )
                else:
                    failures += 1
                    await websocket.send_json(
                        {"message": "error", "data": {"message": str(error.detail)}}
                    )
            except (ValueError, ValidationError, IntegrityError):
                # Invalid packets do not kill a good connection or leak DB details.
                await websocket.send_json(
                    {
                        "message": "error",
                        "data": {
                            "message": "Invalid message or conflicting coordinates"
                        },
                    }
                )
                failures += 1
            if failures >= 10:
                with Session(get_engine()) as session:
                    audit(session, "device_abuse_disconnect", owner, id)
                await websocket.close(
                    code=1008, reason="Repeated invalid or excessive uploads"
                )
                break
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
            reset_mine_connection(id, owner.org_id)
            computer = update_computer(id, online=False)
            if computer:
                await client_events.publish("computer", computer)
