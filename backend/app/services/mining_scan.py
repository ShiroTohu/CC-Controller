"""Plan paid stationary scans and merge Search samples newer than scoped terrain."""

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import text, tuple_
from sqlmodel import Session, select
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.core.database import get_engine
from app.core.rate_limits import block_upload_burst, rate_limits
from app.core.security import policy
from app.models.auth import User
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.exploration import ExplorationJob
from app.schemas.block import BlockCreate
from app.schemas.mining import Cell, MinePoint
from app.schemas.mining_quarry import CHUNK_SIZE
from app.schemas.mining_region import MiningRunRegion
from app.schemas.mining_scan import (
    MAX_SCAN_RADIUS,
    MAX_SCAN_ROWS,
    ManualScanSummary,
    ScanObservation,
    ScanPose,
    StationaryScanRequest,
    StationaryScanResult,
    StationaryScanSummary,
)
from app.schemas.mining_search import SearchSelection
from app.services.access import Scope, get_scope
from app.services.build_runtime import unfinished_build
from app.services.device_service import lock_terrain_writes, observation_limits
from app.services.exploration_planner import PlanningLimit, WorldMap, search
from app.services.mine_runtime import unfinished_mine
from app.services.mining import NEVER_DIG, require_mining_device
from app.services.observations import store_observations
from app.services.telemetry_service import serialize
from app.services.terrain import chunk_versions
from app.websockets.events import client_events
from app.websockets.manager import computer_manager
from app.websockets.stationary_scan import ScanUploadScope


def _pose(device) -> ScanPose:
    try:
        return ScanPose(x=device.x, y=device.y, z=device.z, direction=device.direction)
    except ValidationError as error:
        raise HTTPException(409, "No valid turtle pose to scan from") from error


def _minimum_radius(pose: ScanPose, selection: SearchSelection) -> int:
    if selection.run_region is not None:
        return max(1, selection.run_region.minimum_radius(pose.cell()))
    y_distance = max(0, selection.min_y - pose.y, pose.y - selection.max_y)
    return min(
        max(1, y_distance, x0 - pose.x, pose.x - x1, z0 - pose.z, pose.z - z1)
        for x0, x1, z0, z1 in (chunk.bounds() for chunk in selection.chunks)
    )


def _legacy_scan_sections(pose: ScanPose, selection: SearchSelection):
    x0, y0, z0 = ((axis - MAX_SCAN_RADIUS) // CHUNK_SIZE for axis in pose.cell())
    x1, y1, z1 = ((axis + MAX_SCAN_RADIUS) // CHUNK_SIZE for axis in pose.cell())
    return [
        (x, y, z)
        for x, z in selection.chunk_keys
        if x0 <= x <= x1 and z0 <= z <= z1
        for y in range(
            max(y0, selection.min_y // CHUNK_SIZE),
            min(y1, selection.max_y // CHUNK_SIZE) + 1,
        )
    ]


def _exact_scan_mask(pose: ScanPose, region: MiningRunRegion) -> tuple[str, set[Cell]]:
    radius = MAX_SCAN_RADIUS
    side = 2 * radius + 1
    lower = pose.x - radius, pose.y - radius, pose.z - radius
    upper = pose.x + radius, pose.y + radius, pose.z + radius
    x0, y0, z0 = lower
    mask = bytearray((side**3 + 7) // 8)
    sections = set()
    for run in region.clipped_runs(lower, upper):
        # X varies fastest; byte bit 0 is the lowest index in the byte.
        line = ((run.y - y0) * side + run.z - z0) * side - x0
        for x in range(run.min_x, run.max_x + 1):
            byte, bit = divmod(line + x, 8)
            mask[byte] |= 1 << bit
        sections.update(
            (chunk_x, run.y // CHUNK_SIZE, run.z // CHUNK_SIZE)
            for chunk_x in range(run.min_x // CHUNK_SIZE, run.max_x // CHUNK_SIZE + 1)
        )
    return mask.hex(), sections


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
        if selection.run_region is not None:
            mask, sections = _exact_scan_mask(pose, selection.run_region)
            command_selection = {"mask": mask, "ore_types": selection.ore_types}
        else:
            sections = _legacy_scan_sections(pose, selection)
            command_selection = selection.model_dump()
        arguments = {
            "min_radius": minimum,
            "max_rows": max_rows,
            "fuel_reserve": _fuel_reserve(session, device, pose),
            "selection": command_selection,
        }
        # Record at most 27 sections as the last read before dispatch. A write
        # even to a different cell in a sampled section invalidates that section.
        versions = chunk_versions(session, scope, sections)
        return device.owner_id, pose, arguments, versions


def _merge_scan_rows(
    session: Session,
    scope: Scope,
    device: Computer,
    rows: dict[Cell, ScanObservation],
    dispatched_versions: dict[Cell, str],
):
    axes = Block.x, Block.y, Block.z
    query = scope.query(Block, kind="map").where(tuple_(*axes).in_(list(rows)))
    if session.get_bind().dialect.name == "sqlite":
        session.execute(text("BEGIN IMMEDIATE"))
    else:
        lock_terrain_writes(session, device.org_id)
        # Position telemetry may delete an observation without the advisory
        # lock. Lock matching rows before reading revisions so an in-flight
        # delete either bumps the fence first or takes effect after this merge.
        query = query.with_for_update()

    latest = {}
    owned = {}
    for block in session.exec(query.order_by(Block.id)):
        cell = block.x, block.y, block.z
        latest[cell] = block
        if block.owner_id == device.owner_id:
            owned[cell] = block

    sections = {cell: tuple(axis // CHUNK_SIZE for axis in cell) for cell in rows}
    versions = chunk_versions(session, scope, set(sections.values()))
    occupied = set(
        session.exec(
            select(Computer.x, Computer.y, Computer.z)
            .filter_by(
                org_id=device.org_id,
                world_id=device.world_id,
                dimension=device.dimension,
                owner_id=device.owner_id,
            )
            .where(tuple_(Computer.x, Computer.y, Computer.z).in_(list(rows)))
        ).all()
    )
    observations = []
    for cell, row in rows.items():
        section = sections[cell]
        if cell in occupied or dispatched_versions.get(section) != versions[section]:
            continue
        previous = owned.get(cell)
        direction = (
            previous.direction if previous and previous.name == row.name else None
        )
        if (
            previous
            and latest[cell].id != previous.id
            and latest[cell].name != row.name
        ):
            # The map uses latest-created visible rows for shared coordinates.
            # Promote our own stale row via reinsert so it won't stay shadowed.
            # Other owners' rows are untouched; IDs are not the freshness fence.
            session.delete(previous)
        observations.append(BlockCreate(**row.model_dump(), direction=direction))
    session.flush()
    changed = [
        serialize(row)
        for row in store_observations(session, device, observations, skip_occupied=True)
    ]
    return observations, changed


def _store(
    scope: Scope,
    data: StationaryScanRequest,
    expected_owner: int,
    expected: ScanPose,
    result: StationaryScanResult,
    max_rows: int,
    dispatched_versions: dict[Cell, str],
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
        observations, changed = [], []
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
            observations, changed = _merge_scan_rows(
                session, current_scope, device, rows, dispatched_versions
            )
            session.commit()
    selected_ores = set(data.selection.ore_types) - NEVER_DIG
    summary = StationaryScanSummary(
        surveyed_cells=len(observations),
        observed_ore=sum(row.name in selected_ores for row in observations),
        radius=radius,
        center=MinePoint(x=expected.x, y=expected.y, z=expected.z),
    )
    return summary, changed


def _limit_scan(scope: Scope):
    rate_limits.consume(("stationary-scan-user", scope.user.id), 30, burst=4)
    rate_limits.consume(("stationary-scan-org", scope.user.org_id), 120, burst=12)


async def stationary_scan(scope: Scope, data: StationaryScanRequest):
    _limit_scan(scope)
    owner_id, expected, arguments, versions = await run_in_threadpool(
        _prepare, scope, data
    )
    result = await computer_manager.stationary_scan.request(
        data.computer_id, expected, arguments
    )
    summary, changed = _store(
        scope, data, owner_id, expected, result, arguments["max_rows"], versions
    )
    await client_events.publish_batch("block", changed)
    return summary


def _prepare_manual_scan(scope: Scope, computer_id: int):
    with Session(get_engine()) as session:
        device = require_mining_device(session, scope, computer_id)
        if unfinished_mine(session, device.id) or unfinished_build(session, device.id):
            raise HTTPException(
                409, "Finish or cancel the turtle’s Mine or Build before scanning"
            )
        pose = _pose(device)
        upload_scope = ScanUploadScope(
            operator_id=scope.user.id,
            owner_id=device.owner_id,
            org_id=device.org_id,
            world_id=device.world_id,
            dimension=device.dimension,
        )
        return pose, _fuel_reserve(session, device, pose), upload_scope


async def manual_geo_scan(
    scope: Scope, computer_id: int, session_id: str | None = None
) -> ManualScanSummary:
    _limit_scan(scope)
    pose, fuel_reserve, upload_scope = await run_in_threadpool(
        _prepare_manual_scan, scope, computer_id
    )
    result = await computer_manager.stationary_scan.request(
        computer_id,
        pose,
        {"full": True, "fuel_reserve": fuel_reserve},
        upload_scope=upload_scope,
        manual_session_id=session_id,
    )
    return ManualScanSummary(
        radius=result.radius,
        center=MinePoint(x=pose.x, y=pose.y, z=pose.z),
    )
