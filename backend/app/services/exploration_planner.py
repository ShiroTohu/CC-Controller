"""Disk-backed, scoped voxel lookup with a bounded per-request chunk cache."""

import heapq
import itertools
from collections import OrderedDict
from time import monotonic

from sqlmodel import Session, select
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.exploration import ExplorationScan, ExplorationVisit
from app.services.access import Scope

AIR = {"minecraft:air", "minecraft:cave_air", "minecraft:void_air"}
DELTAS = ((1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1), (0, 1, 0), (0, -1, 0))
MAX_BACKFILL_WIDTH = 24
MAX_BACKFILL_APPROACH_STEPS = 8
BACKFILL_PREFERENCE = 8


def point(value):
    return tuple(value[key] for key in ("x", "y", "z"))


def coordinates(value):
    return dict(zip(("x", "y", "z"), value))


def adjacent(value):
    for delta in DELTAS:
        other = tuple(a + b for a, b in zip(value, delta))
        if (
            abs(other[0]) <= 30000000
            and abs(other[2]) <= 30000000
            and -64 <= other[1] <= 319
        ):
            yield other


def distance(a, b):
    return sum(abs(x - y) for x, y in zip(a, b))


def edge_key(a, b):
    return ",".join(map(str, a)) + ">" + ",".join(map(str, b))


class PlanningLimit(Exception):
    pass


class WorldMap:
    def __init__(self, session: Session, scope: Scope, computer_id, current, settings):
        self.session, self.scope, self.current = session, scope, current
        self.settings = settings
        self.deadline = monotonic() + settings.exploration_search_seconds
        self.chunks = OrderedDict()
        self.computer_id = computer_id
        self.has_scans = computer_id is not None and (
            session.exec(
                select(ExplorationScan.sequence)
                .where(ExplorationScan.computer_id == computer_id)
                .limit(1)
            ).first()
            is not None
        )
        self.occupied = {
            (row.x, row.y, row.z)
            for row in session.exec(
                scope.query(Computer).where(Computer.id != computer_id)
            )
        }

    def budget(self):
        if monotonic() > self.deadline:
            raise PlanningLimit(
                "Server planning time budget reached; increase EXPLORATION_SEARCH_SECONDS and press R to retry"
            )

    def chunk(self, value):
        self.budget()
        key = tuple(axis // 16 for axis in value)
        if key in self.chunks:
            self.chunks.move_to_end(key)
            return self.chunks[key]
        cells, scanned = {}, set()
        for model in (ExplorationVisit, Block):
            query = self.scope.query(model, kind="map")
            for axis, lower in zip((model.x, model.y, model.z), key):
                query = query.where(axis >= lower * 16, axis < lower * 16 + 16)
            if model is Block:
                query = query.order_by(Block.id)
            for index, row in enumerate(
                self.session.exec(query.execution_options(yield_per=256))
            ):
                if index % 256 == 0:
                    self.budget()
                cell = (row.x, row.y, row.z)
                if model is ExplorationVisit:
                    cells[cell] = "air"
                    if row.scanned:
                        scanned.add(cell)
                else:
                    cells[cell] = "air" if row.name in AIR else row.name
        scans = []
        if self.has_scans:
            query = select(ExplorationScan).where(
                ExplorationScan.computer_id == self.computer_id
            )
            for axis, lower in zip(
                (ExplorationScan.x, ExplorationScan.y, ExplorationScan.z), key
            ):
                query = query.where(axis.between(lower * 16 - 16, lower * 16 + 31))
            scans = self.session.exec(
                query.order_by(ExplorationScan.sequence.desc())
            ).all()
        chunk = cells, scanned, scans
        self.chunks[key] = chunk
        if len(self.chunks) > self.settings.exploration_cache_chunks:
            self.chunks.popitem(last=False)
        return chunk

    def get(self, value):
        if value == self.current:
            return "air"
        if value in self.occupied:
            return "computer"
        cells, _, scans = self.chunk(value)
        known = cells.get(value)
        if known not in (None, "air"):
            return known
        for scan in scans:
            if scan.covers(value):
                return "occupied" if scan.blocks(value) else "air"
        return known

    def scanned(self, value):
        _, inspected, scans = self.chunk(value)
        return value in inspected or any(scan.covers(value, margin=1) for scan in scans)


def _crosses_gap(world, approach, target):
    """A horizontal stretch of unknown cells between two known-air cells."""
    x, y, z = approach
    if target[1] != y:
        return False
    dx, dz = target[0] - x, target[2] - z
    for step in range(2, MAX_BACKFILL_WIDTH + 2):
        far_x, far_z = x + dx * step, z + dz * step
        if abs(far_x) > 30000000 or abs(far_z) > 30000000:
            break
        observed = world.get((far_x, y, far_z))
        if observed is not None:
            return observed == "air"
    return False


def search(
    world: WorldMap, start, goal=None, *, home=None, avoided=None, region=None, scan_from=None
):
    """A* to a fixed goal; best-first frontier selection otherwise. Never enter unknown space."""
    if goal is not None and world.get(goal) != "air":
        return None
    counter = itertools.count()
    heap = [(distance(start, goal) if goal else 0, 0, next(counter), 0, start)]
    costs, parents, closed = {start: 0}, {}, set()
    best, best_score = None, float("inf")
    while heap:
        priority, _, _, cost, cell = heapq.heappop(heap)
        if cell in closed:
            continue
        nearby = cost <= MAX_BACKFILL_APPROACH_STEPS
        if goal is None:
            # Beyond the local lookahead, every remaining frontier has this penalty.
            lower_bound = priority if nearby else priority + BACKFILL_PREFERENCE
            if lower_bound >= best_score:
                break
        closed.add(cell)
        if len(closed) > world.settings.exploration_search_nodes:
            raise PlanningLimit(
                "Server planning node budget reached; increase EXPLORATION_SEARCH_NODES and press R to retry"
            )
        if len(closed) % 64 == 0:
            world.budget()
        if goal is not None and cell == goal:
            best = cell
            break
        neighbors = tuple(adjacent(cell))
        observed = None
        if goal is None:
            approach_score = cost + max(0, cell[1] - home[1]) * 8
            if approach_score < best_score:
                observed = {other: world.get(other) for other in neighbors}
                targets = scan_from(cell) if scan_from else [
                    other for other, kind in observed.items()
                    if kind is None and (region is None or region.contains(other))
                ]
                if targets or (scan_from is None and region is None and not world.scanned(cell)):
                    surface = any(kind not in (None, "air") for kind in observed.values())
                    score = approach_score + (0 if surface else 8)
                    if score < best_score and (
                        not nearby
                        or not any(_crosses_gap(world, cell, target) for target in targets)
                    ):
                        score += BACKFILL_PREFERENCE
                    if score < best_score:
                        best, best_score = cell, score
        for other in neighbors:
            if (
                other in closed
                or (observed[other] if observed is not None else world.get(other)) != "air"
                or edge_key(cell, other) in (avoided or {})
            ):
                continue
            new_cost = cost + 1
            if new_cost < costs.get(other, float("inf")):
                costs[other], parents[other] = new_cost, cell
                heuristic = distance(other, goal) if goal is not None else 0
                heapq.heappush(
                    heap,
                    (new_cost + heuristic, -new_cost, next(counter), new_cost, other),
                )
    if best is None:
        return None
    route = []
    while best != start:
        route.append(best)
        best = parents[best]
    return list(reversed(route))
