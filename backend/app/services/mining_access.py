"""Validate separately confirmed access against observed and live terrain."""

from collections.abc import Callable, Mapping, Set
from dataclasses import dataclass
from heapq import heappop, heappush

from sqlalchemy import func
from sqlmodel import Session, select

from app.models.blocks import Block
from app.schemas.mining import Cell, MineBlock, MinePlan
from app.schemas.mining_access import (
    MAX_ACCESS_ROUTE_NODES,
    AccessApproval,
    AccessCorridor,
    AccessEstimate,
    MiningAccessPreview,
)
from app.services.access import Scope
from app.services.mine_planner import PERMITTED_TYPES, Step, key, neighbors
from app.services.mining import NEVER_DIG, matches_mine_target
from app.services.terrain import AIR

HOST_TYPES = PERMITTED_TYPES & {
    "minecraft:stone",
    "minecraft:granite",
    "minecraft:diorite",
    "minecraft:andesite",
    "minecraft:deepslate",
    "minecraft:tuff",
    "minecraft:calcite",
    "minecraft:netherrack",
    "minecraft:blackstone",
    "minecraft:basalt",
    "minecraft:end_stone",
}
PREVIEW_RADIUS = 12
MAX_APPROACH_MOVES = 48
HOST_COST = 8


@dataclass
class _Routes:
    parents: dict[Cell, Cell | None]
    reached: dict[Cell, Cell]

    def first_path(self) -> tuple[Cell, ...] | None:
        if not self.reached:
            return None
        cell = next(iter(self.reached.values()))
        path = []
        while self.parents[cell] is not None:
            path.append(cell)
            cell = self.parents[cell]
        return tuple(reversed(path))


def _walk(
    start: Cell,
    wanted: Set[Cell],
    occupied: Set[Cell],
    read_type: Callable[[Cell], str | None],
    allowed_hosts: Mapping[Cell, str],
    move_limit: int,
    *,
    first_only: bool,
) -> _Routes:
    """Traverse known air, optionally paying extra for an exact host cell."""
    queue = [(0, 0, start, None)]
    best = {start: (0, 0)}
    routes = _Routes({}, {})
    while queue and len(routes.parents) < MAX_ACCESS_ROUTE_NODES:
        cost, steps, cell, parent = heappop(queue)
        if cell in routes.parents or best[cell] != (cost, steps):
            continue
        routes.parents[cell] = parent
        for other in neighbors(cell):
            if other in occupied:
                continue
            if other in wanted:
                routes.reached.setdefault(other, cell)
                if first_only:
                    return routes
            if steps >= move_limit or other in routes.parents:
                continue
            name = read_type(other)
            if name in AIR:
                edge = 1
            elif name is not None and allowed_hosts.get(other) == name:
                edge = HOST_COST
            else:
                continue
            score = cost + edge, steps + 1
            if other not in best or score < best[other]:
                best[other] = score
                heappush(queue, (*score, other, cell))
    return routes


def _max_moves(fuel, return_length=0):
    if fuel == "unlimited":
        return MAX_APPROACH_MOVES
    # Every new outbound move may have to be repeated in reverse. Keep the
    # verified route from current pose to home and two spare units of fuel.
    return min(MAX_APPROACH_MOVES, max(0, (fuel - return_length - 2) // 2))


def _observed_near_home(session: Session, scope: Scope, home: Cell):
    axes = Block.x, Block.y, Block.z
    latest_ids = (
        scope.query(Block, kind="map")
        .with_only_columns(func.max(Block.id))
        .where(
            *(
                axis.between(value - PREVIEW_RADIUS, value + PREVIEW_RADIUS)
                for axis, value in zip(axes, home)
            ),
            Block.y.between(-64, 319),
        )
        .group_by(*axes)
    )
    rows = session.exec(select(*axes, Block.name).where(Block.id.in_(latest_ids)))
    return {(x, y, z): name for x, y, z, name in rows}


def preview_access(
    session: Session,
    scope: Scope,
    plan: MinePlan,
    home: Cell,
    fuel,
    occupied: Set[Cell],
) -> tuple[MiningAccessPreview, AccessApproval | None]:
    """Build one repeatable corridor proposal from the current scoped map."""
    observed = _observed_near_home(session, scope, home)
    wanted = {
        cell
        for cell, name in observed.items()
        if cell != home
        and cell not in occupied
        and matches_mine_target(plan, cell, name, permitted_types=PERMITTED_TYPES)
    }
    if not wanted:
        return MiningAccessPreview(), None
    move_limit = _max_moves(fuel)
    air = _walk(home, wanted, occupied, observed.get, {}, move_limit, first_only=False)
    path = air.first_path()
    air_only = (
        AccessEstimate(ore_targets=1, moves=len(path) * 2, host_rock_digs=0)
        if path is not None
        else None
    )
    other_targets = wanted - air.reached.keys()
    if not other_targets or move_limit == 0:
        return MiningAccessPreview(air_only=air_only), None
    # Target cells have their own authorization and accounting. Never propose
    # them as host even if their observed material happens to be host rock.
    hosts = {
        cell: name
        for cell, name in observed.items()
        if name in HOST_TYPES
        and cell not in plan.target_cells
        and cell not in plan.selection.kept_cells
        and cell not in occupied
    }
    path = _walk(
        home,
        other_targets,
        occupied,
        observed.get,
        hosts,
        move_limit,
        first_only=True,
    ).first_path()
    if not path:
        return MiningAccessPreview(air_only=air_only), None
    digs = sum(cell in hosts for cell in path)
    if not digs:
        return MiningAccessPreview(air_only=air_only), None
    corridor = AccessCorridor(
        cells=tuple(
            MineBlock(x=x, y=y, z=z, block_type=observed[x, y, z]) for x, y, z in path
        ),
        dig_budget=digs,
    )
    approval = approve_access_corridor(
        corridor,
        observed_types=observed,
        permitted_host_types=HOST_TYPES,
        kept_cells=plan.selection.kept_cells,
        protected_cells=occupied,
        air_hints=tuple(air.parents),
    )
    moves = len(path) * 2
    target_count = 1
    # Compare conservative, independent round trips. Include the already
    # reachable target in the combined estimate when both trips fit the fuel.
    if air_only and (fuel == "unlimited" or moves + air_only.moves + 2 <= fuel):
        moves += air_only.moves
        target_count += air_only.ore_targets
    return MiningAccessPreview(
        air_only=air_only,
        with_corridor=AccessEstimate(
            ore_targets=target_count, moves=moves, host_rock_digs=digs
        ),
        corridor=corridor,
    ), approval


def next_access_step(
    approval: AccessApproval,
    current: Cell,
    targets: Set[Cell],
    seen: Mapping[str, str],
    occupied: Set[Cell],
    kept: Set[Cell],
    charged: Set[Cell],
    fuel,
    return_length: int,
) -> Step | None:
    def read_type(cell):
        # Live observations override even a previously mapped air cell.
        observed = seen.get(key(cell))
        if observed is not None:
            return observed
        # A charged cell may be checked for air again after an operator clears
        # it, but is never present in the set of allowed hosts.
        if cell in approval.air_cells or cell in charged:
            return "minecraft:air"
        return approval.corridor.host_types_by_cell.get(cell)

    limit = _max_moves(fuel, return_length)
    path = _walk(
        current, targets, occupied, read_type, {}, limit, first_only=True
    ).first_path()
    if path is None:
        hosts = {
            cell: name
            for cell, name in approval.corridor.host_types_by_cell.items()
            if matches_approved_access(
                approval,
                cell,
                name,
                permitted_host_types=HOST_TYPES,
                kept_cells=kept,
                protected_cells=occupied,
                charged_cells=charged,
            )
        }
        if hosts:
            path = _walk(
                current, targets, occupied, read_type, hosts, limit, first_only=True
            ).first_path()
    if not path:
        return None
    cell = path[0]
    live_type = seen.get(key(cell))
    if live_type is None:
        return Step("inspect", cell)
    if live_type in AIR:
        return Step("move", cell)
    return Step("dig", cell, live_type)


def approve_access_corridor(
    proposed: AccessCorridor,
    *,
    observed_types: Mapping[Cell, str],
    permitted_host_types: Set[str],
    kept_cells: Set[Cell],
    protected_cells: Set[Cell],
    air_hints: tuple[Cell, ...] = (),
) -> AccessApproval:
    """Run on explicit confirmation, using fresh scoped observations."""
    for block in proposed.cells:
        cell = block.cell()
        if observed_types.get(cell) != block.block_type:
            raise ValueError(f"Access corridor cell {cell} is unknown or has changed")
    for cell, block_type in proposed.host_types_by_cell.items():
        if (
            cell in kept_cells
            or cell in protected_cells
            or block_type in NEVER_DIG
            or block_type not in permitted_host_types
        ):
            raise ValueError(f"Access excavation at {cell} is not permitted")
    return AccessApproval(corridor=proposed, air_hints=air_hints)


def matches_approved_access(
    approval: AccessApproval,
    cell: Cell,
    live_type: str,
    *,
    permitted_host_types: Set[str],
    kept_cells: Set[Cell],
    protected_cells: Set[Cell],
    charged_cells: Set[Cell],
) -> bool:
    """Check one live dig; the caller serializes and journals budget charges.

    Include unresolved digs that may have executed in charged_cells. A third
    party refilling a charged cell never authorizes an automatic repeat dig.
    """
    return (
        len(charged_cells) < approval.corridor.dig_budget
        and cell not in charged_cells
        and cell not in kept_cells
        and cell not in protected_cells
        and live_type not in NEVER_DIG
        and live_type in permitted_host_types
        and approval.corridor.host_types_by_cell.get(cell) == live_type
    )
