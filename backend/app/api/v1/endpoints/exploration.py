"""Device-scoped planning RPC. Never accepts executable code or arbitrary actions."""

from fastapi import APIRouter, HTTPException, Request
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool
from app.core.database import get_engine
from app.models.computers import Computer
from app.models.exploration import ExplorationJob, ExplorationRegion
from app.schemas.exploration import ExplorationRequest, GeoScanBatch
from app.services.access import RequestScope
from app.services.server_exploration import control, upload_geoscan, device_lock
from app.services.telemetry_service import append_log
from app.websockets.computer import update_computer
from app.websockets.events import client_events
from app.schemas.exploration_region import SetExplorationRegion, FillExplorationGap
from app.services.exploration_region import SCOPE_KEYS, load_region, fill_gap
from app.services.exploration_planner import WorldMap, PlanningLimit
from app.core.config import get_settings
from app.core.rate_limits import rate_limits

router = APIRouter(tags=["exploration"])


def region_turtle(session, scope, computer_id, *, edit=False):
    computer = session.exec(scope.query(Computer).where(Computer.id == computer_id)).first()
    if computer is None:
        raise HTTPException(404, "Turtle not found")
    if computer.type != "turtle":
        raise HTTPException(409, "Select a turtle")
    if edit and computer.owner_id != scope.user.id and not scope.org.share_control:
        raise HTTPException(403, "Turtle control is not shared")
    return computer


@router.get("/exploration/{computer_id}/region")
def get_region(computer_id: int, scope: RequestScope):
    with Session(get_engine()) as session:
        computer = region_turtle(session, scope, computer_id)
        return {"region": load_region(session, computer)}


@router.put("/exploration/{computer_id}/region")
def set_region(computer_id: int, data: SetExplorationRegion, scope: RequestScope):
    with device_lock(computer_id), Session(get_engine()) as session:
        computer = region_turtle(session, scope, computer_id, edit=True)
        rate_limits.consume(("exploration-region", scope.user.id), 30, burst=5)
        job = session.get(ExplorationJob, computer_id)
        if job and job.status not in ("paused", "completed"):
            raise HTTPException(409, "Pause exploration before changing its region")
        # A prior owner's/world's region must never silently become this one's.
        load_region(session, computer)
        stored = session.get(ExplorationRegion, computer_id)
        if data.region is None:
            if stored:
                session.delete(stored)
        else:
            stored = stored or ExplorationRegion(
                computer_id=computer_id,
                **{key: getattr(computer, key) for key in SCOPE_KEYS},
                region_json="",
            )
            stored.region_json = data.region.model_dump_json()
            session.add(stored)
        session.commit()
        return {"region": data.region}


@router.post("/exploration/{computer_id}/fill")
def select_gap(computer_id: int, data: FillExplorationGap, scope: RequestScope):
    with Session(get_engine()) as session:
        computer = region_turtle(session, scope, computer_id, edit=True)
        rate_limits.consume(("exploration-fill", scope.user.id), 30, burst=3)
        world = WorldMap(
            session, scope, computer_id, (computer.x, computer.y, computer.z), get_settings()
        )
        try:
            return {"region": fill_gap(world, data)}
        except PlanningLimit as error:
            raise HTTPException(422, str(error))
        except ValidationError:
            raise HTTPException(422, "Gap exceeds the exact region run limit")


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
        await client_events.publish_batch("block", observations)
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
    await client_events.publish_batch("block", blocks)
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
