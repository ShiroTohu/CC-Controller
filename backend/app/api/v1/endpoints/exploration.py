"""Device-scoped planning RPC. Never accepts executable code or arbitrary actions."""

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool
from app.core.database import get_engine
from app.models.computers import Computer
from app.models.exploration import ExplorationJob
from app.schemas.exploration import ExplorationRequest, GeoScanBatch
from app.services.access import RequestScope
from app.services.server_exploration import control, upload_geoscan
from app.services.telemetry_service import append_log
from app.websockets.computer import update_computer
from app.websockets.events import client_events

router = APIRouter(tags=["exploration"])


@router.post("/device/exploration")
async def exploration_control(data: ExplorationRequest, request: Request):
    # Bearer capability only. Browser cookies are not accepted as device authority.
    response, pose, observations, change = await run_in_threadpool(
        control, request.headers.get("authorization"), data
    )
    if pose:
        computer = await run_in_threadpool(
            update_computer, response["computer_id"], {**pose, "fuel": data.fuel}
        )
        await client_events.publish("computer", computer)
        for block in observations:
            await client_events.publish("block", block)
    if change:
        status, reason = change
        entry = await run_in_threadpool(
            append_log,
            response["computer_id"],
            "warning" if status == "paused" else "info",
            "Exploration: " + reason,
        )
        await client_events.publish("log", entry)
    return response


@router.post("/device/exploration/scan")
async def exploration_scan(data: GeoScanBatch, request: Request):
    try:
        count, blocks = await run_in_threadpool(
            upload_geoscan, request.headers.get("authorization"), data
        )
    except IntegrityError:
        raise HTTPException(503, "Terrain changed during scan upload; retry the batch")
    for block in blocks:
        await client_events.publish("block", block)
    return {"accepted": count}


@router.get("/exploration/{computer_id}")
def exploration_status(computer_id: int, scope: RequestScope):
    with Session(get_engine()) as session:
        if (
            session.exec(
                scope.query(Computer).where(Computer.id == computer_id)
            ).first()
            is None
        ):
            raise HTTPException(404, "Turtle not found")
        job = session.get(ExplorationJob, computer_id)
        if job is None:
            return {"status": "idle", "reason": "No server exploration job yet"}
        return {
            "status": job.status,
            "reason": job.reason,
            "steps": job.steps,
            "visits": job.visits,
            "home": {"x": job.home_x, "y": job.home_y, "z": job.home_z},
        }
