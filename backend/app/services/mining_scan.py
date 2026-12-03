"""Plan paid stationary scans conservatively and fill gaps in the scoped map."""

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import text, tuple_
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.core.database import get_engine
from app.core.rate_limits import block_upload_burst, rate_limits
from app.core.security import policy
from app.models.auth import User
from app.models.blocks import Block
from app.models.exploration import ExplorationJob
from app.schemas.block import BlockCreate
from app.schemas.mining import MinePoint
from app.schemas.mining_scan import (
    MAX_SCAN_RADIUS,
    MAX_SCAN_ROWS,
    ScanPose,
    StationaryScanRequest,
    StationaryScanResult,
    StationaryScanSummary,
)
from app.schemas.mining_search import SearchSelection
from app.services.access import Scope, get_scope
from app.services.device_service import lock_terrain_writes
from app.services.exploration_planner import PlanningLimit, WorldMap, search
from app.services.mine_runtime import unfinished_mine
from app.services.mining import NEVER_DIG, require_mining_device
from app.services.observations import store_observations
from app.services.server_exploration import observation_limits
from app.services.telemetry_service import serialize
from app.websockets.events import client_events
from app.websockets.manager import computer_manager


def _pose(device) -> ScanPose:
    try:
        return ScanPose(x=device.x, y=device.y, z=device.z, direction=device.direction)
    except ValidationError as error:
        raise HTTPException(409, "No valid turtle pose to scan from") from error


def _minimum_radius(pose: ScanPose, selection: SearchSelection) -> int:
    y_distance = max(0, selection.min_y - pose.y, pose.y - selection.max_y)
    return min(
        max(1, y_distance, x0 - pose.x, pose.x - x1, z0 - pose.z, pose.z - z1)
        for x0, x1, z0, z1 in (chunk.bounds() for chunk in selection.chunks)
    )


def _fuel_reserve(session, device, pose: ScanPose) -> int | None:
    settings = get_settings()
    reserve = settings.exploration_fuel_reserve + 2
    exploration = session.get(ExplorationJob, device.id)
    if exploration is None or any(
        getattr(device, key) != getattr(exploration, key)
        for key in ("org_id", "owner_id", "world_id", "dimension")
    ):
        return reserve  # There is no saved remote home to return to.
    home = exploration.home_x, exploration.home_y, exploration.home_z
    if home == pose.cell():
        return reserve
    if device.fuel == "unlimited":
        # The device checks live fuel; if it is unexpectedly finite use free scans.
        return None
    owner_scope = get_scope(
        session, session.get(User, device.owner_id), device.world_id, device.dimension
    )
    world = WorldMap(session, owner_scope, device.id, pose.cell(), settings)
    try:
        route = search(world, pose.cell(), home)
    except PlanningLimit:
        route = None
    return None if route is None else reserve + len(route)


def _geo_limits(limit: int) -> tuple[int, int, int]:
    # Match exploration's scanner and shared observation token buckets.
    rate = max(1, limit // 2)
    burst = min(block_upload_burst(limit, 10) - 6, block_upload_burst(rate, 4))
    return rate, burst, min(burst, MAX_SCAN_ROWS)


def _prepare(scope: Scope, data: StationaryScanRequest):
    with Session(get_engine()) as session:
        device = require_mining_device(session, scope, data.computer_id)
        if unfinished_mine(session, device.id):
            raise HTTPException(409, "Turtle already has an unfinished Mine")
        pose = _pose(device)
        selection = data.selection
        minimum = _minimum_radius(pose, selection)
        if minimum > MAX_SCAN_RADIUS:
            raise HTTPException(
                409, "The selected Search area is beyond Geo Scanner range"
            )
        _, _, max_rows = _geo_limits(policy(session).blocks_per_minute)
        arguments = {
            "min_radius": minimum,
            "max_rows": max_rows,
            "fuel_reserve": _fuel_reserve(session, device, pose),
            "selection": selection.model_dump(),
        }
        return device.owner_id, pose, arguments


def _store(
    scope: Scope,
    data: StationaryScanRequest,
    expected_owner: int,
    expected: ScanPose,
    result: StationaryScanResult,
    max_rows: int,
):
    radius = result.radius
    if radius is None or radius < _minimum_radius(expected, data.selection):
        raise HTTPException(502, "Turtle returned a scan outside the selected area")
    if len(result.observations) > max_rows:
        raise HTTPException(502, "Turtle exceeded the Geo Scanner result limit")
    rows = {}
    for observed in result.observations:
        cell = observed.cell()
        if (
            cell in rows
            or cell == expected.cell()
            or not data.selection.contains(cell)
            or max(abs(a - b) for a, b in zip(cell, expected.cell())) > radius
        ):
            raise HTTPException(502, "Turtle returned invalid Geo Scanner coordinates")
        rows[cell] = observed
    with Session(get_engine()) as session:
        operator = session.get(User, scope.user.id)
        if (
            operator is None
            or not operator.enabled
            or operator.org_id != scope.user.org_id
        ):
            raise HTTPException(403, "Scan operator no longer has access")
        current_scope = get_scope(session, operator, scope.world_id, scope.dimension)
        device = require_mining_device(session, current_scope, data.computer_id)
        if (
            device.owner_id != expected_owner
            or _pose(device) != expected
            or unfinished_mine(session, device.id)
            or not computer_manager.mining_executor_idle(device.id)
        ):
            raise HTTPException(
                409, "Turtle scope, pose, or activity changed during the scan"
            )
        limit = policy(session).blocks_per_minute
        changed = []
        if rows:
            rate, burst, cap = _geo_limits(limit)
            if len(rows) > cap:
                raise HTTPException(
                    429, "Scanner upload policy changed; try a new scan"
                )
            rate_limits.consume_many(
                [
                    (("geoscan-device", device.id), rate, burst, len(rows)),
                    *observation_limits(device, limit, len(rows)),
                ]
            )
            if session.get_bind().dialect.name == "sqlite":
                session.execute(text("BEGIN IMMEDIATE"))
            else:
                lock_terrain_writes(session, device.org_id)
            # A new row from a different shared-map owner could otherwise mask
            # a newer known block even though fill_only preserves owned rows.
            axes = Block.x, Block.y, Block.z
            known = set(
                session.execute(
                    current_scope.query(Block, kind="map")
                    .with_only_columns(*axes)
                    .where(tuple_(*axes).in_(list(rows)))
                ).all()
            )
            observations = [
                BlockCreate(**row.model_dump())
                for cell, row in rows.items()
                if cell not in known
            ]
            changed = [
                serialize(row)
                for row in store_observations(
                    session, device, observations, fill_only=True, skip_occupied=True
                )
            ]
            session.commit()
    selected_ores = set(data.selection.ore_types) - NEVER_DIG
    summary = StationaryScanSummary(
        surveyed_cells=len(rows),
        observed_ore=sum(row.name in selected_ores for row in rows.values()),
        radius=radius,
        center=MinePoint(x=expected.x, y=expected.y, z=expected.z),
    )
    return summary, changed


async def stationary_scan(scope: Scope, data: StationaryScanRequest):
    rate_limits.consume(("stationary-scan-user", scope.user.id), 30, burst=4)
    rate_limits.consume(("stationary-scan-org", scope.user.org_id), 120, burst=12)
    owner_id, expected, arguments = await run_in_threadpool(_prepare, scope, data)
    result = await computer_manager.stationary_scan.request(
        data.computer_id, expected, arguments
    )
    summary, changed = _store(
        scope, data, owner_id, expected, result, arguments["max_rows"]
    )
    await client_events.publish_batch("block", changed)
    return summary
