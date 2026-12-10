"""Durable, idempotent one-step planning for authenticated turtles.

The deployment already requires one API worker for live streams. Per-device
locks serialize control requests in that worker; CPU/SQL work runs off its loop.
"""

import json
import threading
import weakref
from time import time

from fastapi import HTTPException
from sqlmodel import Session, delete, select
from app.core.config import get_settings
from app.core.database import get_engine
from app.core.rate_limits import block_upload_burst, rate_limits
from app.core.security import policy
from app.models.auth import User
from app.models.exploration import (
    ExplorationJob,
    ExplorationScan,
    ExplorationVisit,
    PathfindingJob,
)
from app.schemas.exploration import ExplorationRequest, GeoScanBatch
from app.services.access import can_manage_device, get_scope
from app.services.device_service import authenticate_device, observation_limits
from app.services.exploration_planner import (
    WorldMap,
    PlanningLimit,
    coordinates,
    distance,
    edge_key,
    point,
    search,
)
from app.services.observations import store_observations
from app.services.telemetry_service import serialize
from app.core.observability import observed
from app.services.exploration_region import (
    geo_coverage,
    load_region,
    scan_targets,
    terrain_scan_targets,
)
from app.services.pathfinding_jobs import STOPPED, job_region, startable_job
from app.websockets.manager import computer_manager

_locks = weakref.WeakValueDictionary()
_registry_lock = threading.Lock()
_planning_slots = threading.BoundedSemaphore(get_settings().exploration_parallel_plans)
MAX_SCAN_HISTORY = 128
MOVE_FUEL_MARGIN = 2


def device_lock(computer_id):
    with _registry_lock:
        lock = _locks.get(computer_id)
        if lock is None:
            lock = threading.RLock()
            _locks[computer_id] = lock
        return lock


def pose_data(request):
    return request.pose.model_dump(
        exclude={
            "turn_duration_ms",
            "fuel",
            "program_status",
            "game_time",
            "update_available",
        }
    )


def record_visit(session, job, cell, scanned=False, *, preserve=False):
    visit = session.get(ExplorationVisit, (job.computer_id, *cell))
    if visit is None:
        limit = get_settings().exploration_visits_per_device
        if limit and job.visits >= limit:
            raise HTTPException(
                409,
                "Server exploration visit quota reached; increase EXPLORATION_VISITS_PER_DEVICE and press R to resume",
            )
        visit = ExplorationVisit(
            computer_id=job.computer_id,
            **coordinates(cell),
            **{
                key: getattr(job, key)
                for key in ("org_id", "owner_id", "world_id", "dimension")
            },
        )
        job.visits += 1
    visit.scanned = visit.scanned or scanned if preserve else scanned
    session.add(visit)
    session.flush()


def acknowledge(session, job, computer, request, region):
    result = request.result
    command = json.loads(job.response_json).get("command")
    if result is None or command is None or result.command_id != command["id"]:
        raise HTTPException(
            409, "Command acknowledgement mismatch; press R to resynchronize"
        )
    current, origin = point(pose_data(request)), point(command["expected"])
    target = point(command["target"]) if command["kind"] == "move" else origin
    if current not in (origin, target) or (result.success and current != target):
        raise HTTPException(
            409, "Unexpected turtle pose; no further instruction issued"
        )
    observed = {point(row.model_dump()) for row in result.observations}
    if "scan_targets" in command:
        permitted = {point(row) for row in command["scan_targets"]}
        if command["kind"] == "move" and not result.success:
            permitted.add(target)  # Mandatory pre-move obstruction inspection.
        if not observed <= permitted:
            raise HTTPException(422, "Observation is outside the scoped scan instruction")
        if result.geo and (
            not command.get("scoped_geo") or region is None or not result.success
        ):
            raise HTTPException(422, "Geo Scanner sweep was not authorized for this step")
    elif result.geo and result.geo.occupied is None:
        raise HTTPException(422, "Unbounded Geo Scanner sweeps require an occupancy mask")
    if len(observed) != len(result.observations) or any(
        distance(current, cell) != 1 for cell in observed
    ):
        raise HTTPException(
            422, "Observations must be unique immediate neighbors of the reported pose"
        )
    count = len(result.observations)
    if count:
        rate_limits.consume_many(
            observation_limits(computer, policy(session).blocks_per_minute, count)
        )
    observations = [
        serialize(block)
        for block in store_observations(
            session, computer, result.observations, skip_occupied=True
        )
    ]
    required = {
        (current[0] + dx, current[1] + dy, current[2] + dz)
        for dx, dy, dz in (
            (1, 0, 0),
            (-1, 0, 0),
            (0, 1, 0),
            (0, -1, 0),
            (0, 0, 1),
            (0, 0, -1),
        )
        if abs(current[0] + dx) <= 30000000
        and abs(current[2] + dz) <= 30000000
        and -64 <= current[1] + dy <= 320
    }
    record_visit(session, job, current, observed == required, preserve=True)
    coverage = None
    if result.geo:
        occupied = bytes.fromhex(result.geo.occupied) if result.geo.occupied else b""
        if command.get("scoped_geo"):
            coverage = geo_coverage(region, current, result.geo.radius)
            occupied = bytes(voxels & allowed for voxels, allowed in zip(occupied, coverage))
        session.add(
            ExplorationScan(
                computer_id=computer.id,
                sequence=result.command_id,
                **coordinates(current),
                radius=result.geo.radius,
                occupied=occupied,
                coverage=coverage,
            )
        )
        session.flush()
        old = session.exec(
            select(ExplorationScan.sequence)
            .where(ExplorationScan.computer_id == computer.id)
            .order_by(ExplorationScan.sequence.desc())
            .offset(MAX_SCAN_HISTORY)
            .limit(1)
        ).first()
        if old is not None:
            session.exec(
                delete(ExplorationScan).where(
                    ExplorationScan.computer_id == computer.id,
                    ExplorationScan.sequence <= old,
                )
            )
    if current != origin:
        job.steps += 1
    elif command["kind"] == "move" and not result.success:
        avoided = {
            key: until
            for key, until in json.loads(job.avoided_json).items()
            if until > time()
        }
        avoided[edge_key(origin, target)] = time() + 60
        job.avoided_json = json.dumps(dict(list(avoided.items())[-128:]))
    return observations, coverage


@observed("exploration.plan")
def plan(
    session, job, computer, owner, request, region, follow_terrain, run_minutes, *,
    use_geo_scanner,
):
    if not job.legacy_imported:
        job.status, job.reason = (
            "importing",
            "Importing legacy trail; old checkpoint remains untouched",
        )
        return None
    now = time()
    if job.started_at is None:
        job.started_at = now
    time_expired = run_minutes > 0 and now - job.started_at >= run_minutes * 60
    if time_expired:
        job.return_mode = True
    if region is None and request.op in ("start", "import") and not time_expired:
        job.status, job.reason = "running", "Exploring"
        return {"kind": "survey"}
    current = point(pose_data(request))
    home = (job.home_x, job.home_y, job.home_z)
    world = WorldMap(
        session,
        get_scope(session, owner, computer.world_id, computer.dimension),
        computer.id,
        current,
        get_settings(),
    )
    avoided = {
        key: until
        for key, until in json.loads(job.avoided_json).items()
        if until > time()
    }
    if region is not None:
        return plan_region(
            world, job, request, current, home, avoided, region, follow_terrain,
            time_expired=time_expired, use_geo_scanner=use_geo_scanner,
        )
    needs_survey = not job.return_mode and not world.scanned(current)
    if needs_survey and not world.has_scans:
        job.status, job.reason = "running", "Exploring"
        return {"kind": "survey"}
    route_home = search(world, current, home, avoided=avoided)
    if needs_survey:
        job.status, job.reason = "running", "Exploring"
        budget = (
            geo_fuel_budget(request.fuel, len(route_home))
            if route_home is not None
            else 0
        )
        return {"kind": "survey", "geo_fuel": budget}
    if route_home is None:
        job.status, job.reason = (
            "paused",
            f"No known safe route home ({home[0]}, {home[1]}, {home[2]}). "
            "Press R to retry, or H twice to make the current position home.",
        )
        return None
    home_steps = len(route_home)
    reserve = get_settings().exploration_fuel_reserve
    minimum_fuel = home_steps + reserve + MOVE_FUEL_MARGIN + 1
    fuel = request.fuel
    low_fuel = isinstance(fuel, int) and fuel < minimum_fuel
    if low_fuel:
        job.return_mode = True
    if job.return_mode:
        if not route_home:
            job.status = "completed"
            if low_fuel:
                job.reason = (
                    f"Low fuel at home: have {fuel}, need at least {minimum_fuel} to explore "
                    f"({reserve} kept in reserve). Refuel, then press R."
                )
            elif time_expired:
                job.reason = "Exploration time limit reached; returned home"
            else:
                job.reason = "Reached home. Press R to check for more unexplored terrain."
            return None
        if isinstance(fuel, int) and fuel < home_steps:
            job.status, job.reason = (
                "paused",
                f"Cannot return home: have {fuel} fuel, need {home_steps} for the known route. "
                "Refuel, then press R.",
            )
            return None
        route = route_home
        job.status = "returning"
        if low_fuel:
            job.reason = "Returning home to protect the fuel reserve"
        elif time_expired:
            job.reason = "Exploration time limit reached; returning home"
        else:
            job.reason = "Following the return route home"
    else:
        route = None
        if world.has_scans and request.result and not request.result.geo:
            previous = json.loads(job.response_json).get("command") or {}
            if previous.get("frontier"):
                route = search(
                    world, current, point(previous["frontier"]), avoided=avoided
                )
        if not route:
            route = search(world, current, home=home, avoided=avoided)
        if route is None:
            if current == home:
                job.status, job.reason = (
                    "completed",
                    "No reachable unexplored frontiers; press R to resurvey",
                )
                return None
            job.return_mode = True
            route = route_home
            job.status, job.reason = (
                "returning",
                "No reachable frontiers; returning home",
            )
        else:
            job.status, job.reason = "running", "Exploring"
    if not route:
        return {"kind": "survey"}
    command = {"kind": "move", "target": coordinates(route[0])}
    if job.status == "running":
        command["geo_fuel"] = geo_fuel_budget(fuel, home_steps)
        if world.has_scans:
            command["frontier"] = coordinates(route[-1])
    return command


def plan_region(
    world, job, request, current, home, avoided, region, follow_terrain, *,
    time_expired, use_geo_scanner,
):
    """Unrestricted known-air transit, but only selected unknown scan targets.

    Geo Scanner data uses the same boundary as the direct inspections.
    """
    route_home = search(world, current, home, avoided=avoided)
    if route_home is None:
        job.status, job.reason = "paused", "No known safe route home; region exploration paused"
        return None
    fuel = request.fuel
    low_fuel = isinstance(fuel, int) and fuel < (
        len(route_home) + get_settings().exploration_fuel_reserve + MOVE_FUEL_MARGIN + 1
    )
    if low_fuel:
        job.return_mode = True
    if not job.return_mode:
        def terrain_targets(cell):
            return terrain_scan_targets(world, cell, region, home)

        first_sweep = (
            use_geo_scanner and request.op in ("start", "import") and region.contains(current)
        )
        route = [] if first_sweep else search(
            world, current, home=home, avoided=avoided, region=region,
            scan_from=terrain_targets if follow_terrain else None,
        )
        if route is not None:
            job.status = "running"
            job.reason = (
                "Following terrain within selected bounds"
                if follow_terrain else "Exploring selected region"
            )
            destination = route[0] if route else current
            cells = (
                terrain_targets(destination)
                if follow_terrain else scan_targets(world, destination, region)
            )
            command = {"kind": "survey"}
            if route:
                command = {"kind": "move", "target": coordinates(destination)}
            command["scan_targets"] = [coordinates(cell) for cell in cells]
            if use_geo_scanner and (cells or region.contains(destination)):
                command["scoped_geo"] = True
            return command
        job.return_mode = True
        job.survey_exhausted = True
    if not route_home:
        job.status = "completed"
        if low_fuel:
            job.reason = "Low fuel at home; refuel then resume"
        elif time_expired:
            job.reason = "Exploration time limit reached; returned home"
        elif follow_terrain:
            job.reason = "No reachable terrain frontiers within bounds; reached home"
        else:
            job.reason = "No reachable unknown cells in selected region; reached home"
        return None
    if isinstance(fuel, int) and fuel < len(route_home):
        job.status, job.reason = "paused", "Not enough fuel for the known route home"
        return None
    job.status = "returning"
    job.reason = (
        "Exploration time limit reached; returning home"
        if time_expired else "Returning home from selected region"
    )
    return {"kind": "move", "target": coordinates(route_home[0]), "scan_targets": []}


def geo_fuel_budget(fuel, home_steps):
    if not isinstance(fuel, int):
        return 0
    return max(0, fuel - home_steps - get_settings().exploration_fuel_reserve - MOVE_FUEL_MARGIN)


def reply(session, job, request, command=None, *, coverage=None):
    if command:
        command = {
            **command,
            "id": request.sequence,
            "expected": pose_data(request),
            "geo_route": True,
        }
        if job.status == "running":
            home = (job.home_x, job.home_y, job.home_z)
            budget = (
                geo_fuel_budget(request.fuel, 0)
                if point(command["expected"]) == home
                else 0
            )
            command.setdefault("geo_fuel", budget)
    response = {
        "computer_id": job.computer_id,
        "run": job.run,
        "sequence": request.sequence,
        "status": job.status,
        "reason": job.reason,
        "needs_import": not job.legacy_imported,
        "command": command,
        "steps": job.steps,
        "visits": job.visits,
    }
    if coverage is not None:
        response["geo_coverage"] = coverage.hex()
    job.sequence = request.sequence
    job.pose_json = json.dumps(pose_data(request))
    job.response_json = json.dumps(response)
    session.add(job)
    session.commit()
    return response


def confirm_idle_pause(computer_id, org_id, run):
    """An idle controller can confirm a stale shared run has no executor."""
    from app.services.mine_runtime import lock_mining

    with device_lock(computer_id), Session(get_engine()) as session:
        lock_mining(session, org_id)
        job = session.get(ExplorationJob, computer_id)
        if (
            job is None
            or job.pathfinding_job_id is None
            or job.run != run
            or job.status in STOPPED
        ):
            return
        job.status = "paused"
        job.reason = "Controller confirmed idle; start a new run to resume"
        response = json.loads(job.response_json)
        response.update(status=job.status, reason=job.reason, command=None)
        job.response_json = json.dumps(response)
        session.commit()


@observed("exploration.control")
def control(authorization: str | None, request: ExplorationRequest):
    with Session(get_engine()) as session:
        computer, _ = authenticate_device(session, authorization)
        computer_id = computer.id
    with device_lock(computer_id), Session(get_engine()) as session:
        computer, owner = authenticate_device(session, authorization)
        if computer.type != "turtle":
            raise HTTPException(
                409, "Only a turtle can execute exploration instructions"
            )
        if not -64 <= request.pose.y <= 319:
            raise HTTPException(
                422, "Exploration pose is outside supported world height"
            )
        if request.set_home and request.op != "start":
            raise HTTPException(422, "Home can only be changed when starting a new run")
        # One step report carries up to six observations. Keep control capacity
        # above the configured upload throughput, including retries/imports.
        server_policy = policy(session)
        control_limit = max(600, (server_policy.blocks_per_minute + 5) // 6 * 2)
        from app.services.build_runtime import unfinished_build
        from app.services.mine_runtime import lock_mining, unfinished_mine

        lock_mining(session, computer.org_id)
        if unfinished_mine(session, computer.id):
            raise HTTPException(409, "Turtle is reserved for Mine")
        if unfinished_build(session, computer.id):
            raise HTTPException(409, "Turtle is reserved for Build")
        rate_limits.consume(
            ("exploration-control", computer_id),
            control_limit,
            burst=block_upload_burst(control_limit, 60),
        )
        job = session.get(ExplorationJob, computer_id)
        if job and any(
            getattr(job, key) != getattr(computer, key)
            for key in ("owner_id", "org_id", "world_id", "dimension")
        ):
            raise HTTPException(
                409,
                "Exploration ownership/world changed; administrator intervention required",
            )
        duplicate = (
            job
            and job.run == request.run
            and request.op != "pause"
            and request.sequence == job.sequence
        )
        # Start claims a shared job under the same DB lock as the status update.
        # Follow-ups use the current run's job, never a later assignment.
        starting = request.op == "start" and not duplicate
        shared_job = startable_job(session, computer) if starting else None
        if not starting and job and job.pathfinding_job_id is not None:
            shared_job = session.get(PathfindingJob, job.pathfinding_job_id)
            if shared_job is None:
                raise HTTPException(409, "Pathfinding job for this run is unavailable")
        if shared_job:
            region, follow_terrain = job_region(shared_job), shared_job.survey_mode == "terrain"
        else:
            region, follow_terrain = load_region(session, computer), False
        if region is not None and request.region_protocol != 1:
            raise HTTPException(409, "Update the controller before using bounded exploration")
        if duplicate:
            return json.loads(job.response_json), None, [], None
        previous = (job.status, job.reason) if job else None
        if request.op == "start":
            if request.sequence != 0:
                raise HTTPException(409, "Start requests must use sequence zero")
            if job and job.run == request.run:
                raise HTTPException(
                    409, "Start was already processed; use a new run to resume"
                )
            if request.set_home:
                if job is None or not job.legacy_imported:
                    raise HTTPException(
                        409, "Start exploration with R before setting a new home"
                    )
                job.home_x, job.home_y, job.home_z = point(pose_data(request))
            if job is None:
                home = request.home.model_dump() if request.home else pose_data(request)
                job = ExplorationJob(
                    computer_id=computer_id,
                    home_x=home["x"],
                    home_y=home["y"],
                    home_z=home["z"],
                    **{
                        key: getattr(computer, key)
                        for key in ("owner_id", "org_id", "world_id", "dimension")
                    },
                )
            if point(pose_data(request)) == (job.home_x, job.home_y, job.home_z):
                job.return_mode = False
            session.exec(
                delete(ExplorationScan).where(
                    ExplorationScan.computer_id == computer_id
                )
            )
            next_job_id = shared_job.id if shared_job else None
            if next_job_id != job.pathfinding_job_id or not job.return_mode:
                job.survey_exhausted = False
            job.pathfinding_job_id = next_job_id
            if shared_job:
                shared_job.completed = False
            job.started_at = None
            job.run, job.sequence, job.avoided_json = request.run, -1, "{}"
        elif job is None or job.run != request.run:
            raise HTTPException(
                409, "Exploration run was superseded; press R to resynchronize"
            )
        elif request.op != "pause" and request.sequence != job.sequence + 1:
            raise HTTPException(
                409, "Unexpected request sequence; no instruction issued"
            )
        elif request.op != "pause" and job.status in STOPPED:
            raise HTTPException(409, "Exploration run stopped; start a new run to resume")
        pathfinding_job_id = job.pathfinding_job_id
        session.add(job)
        observations = []
        coverage = None
        try:
            if request.op == "import":
                if job.legacy_imported:
                    raise HTTPException(409, "Legacy import already completed")
                if request.home and job.steps == 0:
                    job.home_x, job.home_y, job.home_z = point(
                        request.home.model_dump()
                    )
                for visit in request.visits:
                    record_visit(
                        session,
                        job,
                        point(visit.model_dump()),
                        visit.scanned,
                        preserve=True,
                    )
                job.legacy_imported = request.final
            elif request.op in ("step", "pause") and request.result:
                pending = json.loads(job.response_json).get("command")
                if request.op == "step" or (
                    pending and request.result.command_id == pending["id"]
                ):
                    observations, coverage = acknowledge(session, job, computer, request, region)
            elif request.op == "step":
                raise HTTPException(409, "A command result is required")
            if request.op == "pause":
                job.status, job.reason = "paused", "Paused locally; press R to resume"
                command = None
            else:
                record_visit(
                    session, job, point(pose_data(request)), False, preserve=True
                )
                if not _planning_slots.acquire(
                    timeout=get_settings().exploration_search_seconds
                ):
                    raise PlanningLimit(
                        "Server planner busy; press R to retry or increase EXPLORATION_PARALLEL_PLANS"
                    )
                try:
                    command = plan(
                        session,
                        job,
                        computer,
                        owner,
                        request,
                        region,
                        follow_terrain,
                        server_policy.exploration_run_minutes,
                        use_geo_scanner=bool(shared_job and shared_job.use_geo_scanner),
                    )
                finally:
                    _planning_slots.release()
                # An early return can also end the run. Only a surveyed region
                # with no reachable frontiers is a completed Pathfinding job.
                if shared_job and job.status == "completed" and job.survey_exhausted:
                    shared_job.completed = True
                    job.survey_exhausted = False
        except PlanningLimit as error:
            job.status, job.reason, command = "paused", str(error), None
        except HTTPException as error:
            if error.status_code != 409 or "quota" not in str(error.detail).lower():
                raise
            session.rollback()
            job = session.get(ExplorationJob, computer_id) or job
            job.run = request.run
            job.pathfinding_job_id = pathfinding_job_id
            job.status, job.reason, command = "paused", str(error.detail), None
            observations = []
            coverage = None
        response = reply(session, job, request, command, coverage=coverage)
        change = (
            (job.status, job.reason) if previous != (job.status, job.reason) else None
        )
        return response, request.pose.model_dump(), observations, change


def _authorize_manual_scan_upload(session, computer, center, data: GeoScanBatch):
    upload = computer_manager.stationary_scan.upload_permit(computer.id, data.run)
    scope = upload.scope
    if (
        computer.type != "turtle"
        or any(
            getattr(computer, key) != getattr(scope, key)
            for key in ("owner_id", "org_id", "world_id", "dimension")
        )
        or upload.pose.cell() != center
        or upload.radius != data.radius
        or data.command_id is not None
    ):
        raise HTTPException(409, "Geo Scanner upload does not match the acknowledged scan")
    operator = session.get(User, scope.operator_id)
    if operator is None or not operator.enabled:
        raise HTTPException(403, "Scan operator no longer has access")
    can_manage_device(operator, computer)


def upload_geoscan(authorization: str | None, data: GeoScanBatch, *, manual=False):
    """Fill terrain from an acknowledged scan without advancing the planner."""
    with Session(get_engine()) as session:
        computer, _ = authenticate_device(session, authorization)
        computer_id = computer.id
    with device_lock(computer_id), Session(get_engine()) as session:
        computer, _ = authenticate_device(session, authorization)
        center = point(data.center.model_dump())
        scoped_scan = None
        if manual:
            _authorize_manual_scan_upload(session, computer, center, data)
        else:
            job = session.get(ExplorationJob, computer.id)
            if (
                computer.type != "turtle"
                or not job
                or job.run != data.run
                or any(
                    getattr(job, key) != getattr(computer, key)
                    for key in ("owner_id", "org_id", "world_id", "dimension")
                )
                or session.get(ExplorationVisit, (computer.id, *center)) is None
            ):
                raise HTTPException(
                    409, "Geo Scanner upload no longer belongs to this exploration run"
                )
            if data.command_id is not None:
                scoped_scan = session.get(ExplorationScan, (computer.id, data.command_id))
                if (
                    scoped_scan is None
                    or scoped_scan.coverage is None
                    or (scoped_scan.x, scoped_scan.y, scoped_scan.z) != center
                    or scoped_scan.radius != data.radius
                ):
                    raise HTTPException(
                        409, "Scoped Geo Scanner upload no longer belongs to this exploration run"
                    )
            elif job.pathfinding_job_id is not None or load_region(session, computer) is not None:
                raise HTTPException(409, "A scoped Geo Scanner upload needs an acknowledged sweep")
        cells = {point(row.model_dump()) for row in data.observations}
        if (
            len(cells) != len(data.observations)
            or center in cells
            or any(
                max(abs(axis - origin) for axis, origin in zip(cell, center))
                > data.radius
                for cell in cells
            )
        ):
            raise HTTPException(
                422,
                "Geo Scanner observations must be unique and inside the scan radius",
            )
        if any(
            row.name in ("minecraft:air", "minecraft:cave_air", "minecraft:void_air")
            or row.direction
            or row.state is not None
            for row in data.observations
        ):
            raise HTTPException(
                422,
                "Geo Scanner uploads describe solid or liquid blocks without facing or state",
            )

        limit = policy(session).blocks_per_minute
        geo_rate = max(1, limit // 2)
        burst = min(block_upload_burst(limit, 10) - 6, block_upload_burst(geo_rate, 4))
        count = min(len(data.observations), burst)
        rows = data.observations[:count]
        if scoped_scan is not None:
            rows = [row for row in rows if scoped_scan.includes((row.x, row.y, row.z))]
        rate_limits.consume_many(
            [
                (("geoscan-device", computer.id), geo_rate, burst, count),
                *observation_limits(computer, limit, count),
            ]
        )
        observations = [
            serialize(block)
            for block in store_observations(
                session,
                computer,
                rows,
                fill_only=True,
                skip_occupied=True,
            )
        ]
        session.commit()
        return count, observations
