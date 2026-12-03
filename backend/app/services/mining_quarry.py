"""Evaluate live Quarry targets under the controller's hard dig policy."""

from collections.abc import Set

from app.schemas.mining import Cell
from app.schemas.mining_quarry import QuarryPlan
from app.services.mine_planner import (
    PERMITTED_TYPES,
    Step,
    choose_target,
    distance,
    key,
    neighbors,
    routes,
)
from app.services.mining import NEVER_DIG
from app.services.terrain import AIR

DEFAULT_QUARRY_TYPES = frozenset(
    f"minecraft:{name}"
    for name in (
        "stone",
        "granite",
        "diorite",
        "andesite",
        "deepslate",
        "tuff",
        "calcite",
        "dirt",
        "coarse_dirt",
        "rooted_dirt",
        "grass_block",
        "clay",
        "sandstone",
        "red_sandstone",
        "netherrack",
        "basalt",
        "blackstone",
        "smooth_basalt",
        "end_stone",
        "coal_ore",
        "deepslate_coal_ore",
        "iron_ore",
        "deepslate_iron_ore",
        "copper_ore",
        "deepslate_copper_ore",
        "gold_ore",
        "deepslate_gold_ore",
        "redstone_ore",
        "deepslate_redstone_ore",
        "emerald_ore",
        "deepslate_emerald_ore",
        "lapis_ore",
        "deepslate_lapis_ore",
        "diamond_ore",
        "deepslate_diamond_ore",
        "nether_gold_ore",
        "nether_quartz_ore",
        "ancient_debris",
    )
)

QUARRY_TYPE_POLICY_NOTICE = (
    "Block types do not distinguish placed blocks from naturally generated blocks."
)
QUARRY_SURVEY_CELLS = 4096
MAX_APPROACH_INSPECTIONS = 4096
MAX_MAPPED_ENTRY_MOVES = 48


def matches_quarry_target(
    plan: QuarryPlan,
    cell: Cell,
    live_type: str,
    *,
    permitted_types: Set[str],
    protected_cells: Set[Cell],
) -> bool:
    """Check scope and type only; require separate live action and route safety."""
    policy = plan.block_policy
    return (
        plan.contains(cell)
        and cell not in protected_cells
        and live_type not in NEVER_DIG
        and live_type in permitted_types
        and live_type not in policy.exclude
        and (live_type in DEFAULT_QUARRY_TYPES or live_type in policy.include)
    )


def choose_quarry_target(
    current, target, seen, occupied, outward, home, fuel, candidate
):
    """Approach exactly the next sweep cell, using only checked air for motion."""
    if target not in occupied and target in neighbors(current):
        if fuel < outward[home][0] + 2:
            return None
        return Step("dig", target, candidate) if candidate else Step("inspect", target)
    step = choose_target(
        current, seen, occupied, outward, routes(home, seen, occupied), {target}, fuel
    )
    if step is None or step.target != target or step.kind == "move":
        return step
    return Step("dig", target, candidate) if candidate else Step("inspect", target)


def reachable_top_face(plan, outward, homeward, seen, occupied, fuel):
    """Choose the nearest reachable stance, then the canonical top-layer cell."""
    for stance, (moves, _) in outward.items():
        if stance not in homeward or fuel < moves + homeward[stance][0] + 2:
            continue
        candidates = []
        for cell in (stance, *neighbors(stance)):
            offset = plan.top_offset(cell)
            if offset is None or cell in occupied:
                continue
            observed = seen.get(key(cell))
            if (
                cell == stance
                or observed is None
                or observed in AIR
                or matches_quarry_target(
                    plan,
                    cell,
                    observed,
                    permitted_types=PERMITTED_TYPES,
                    protected_cells=occupied,
                )
            ):
                candidates.append((offset, cell))
        if candidates:
            return min(candidates)[1], stance
    return None


def estimate_entry(plan, home, observed, occupied, fuel):
    seen = {key(cell): name for cell, name in observed.items()}
    charted = routes(home, seen, occupied)
    candidate = reachable_top_face(plan, charted, charted, seen, occupied, fuel)
    if candidate is None:
        return None, ()
    cell, stance = candidate
    if charted[stance][0] > MAX_MAPPED_ENTRY_MOVES:
        return None, ()
    trail = []
    while stance != home:
        length, _ = charted[stance]
        trail.append(stance)
        stance = next(
            other
            for other in neighbors(stance)
            if other in charted and charted[other][0] == length - 1
        )
    return cell, tuple(reversed(trail))


def approach_entry(
    plan, progress, current, home, seen, occupied, outward, homeward, fuel
):
    if progress.entry_hint and progress.approach_hint:
        hinted = {key(cell): "minecraft:air" for cell in progress.approach_hint}
        hinted.update(seen)
        candidate_routes = routes(current, hinted, occupied)
        for stance in neighbors(progress.entry_hint):
            if stance not in candidate_routes:
                continue
            steps, first = candidate_routes[stance]
            if steps and fuel >= outward[home][0] + 2 * steps + 2:
                return Step("move" if seen.get(key(first)) in AIR else "inspect", first)
    # Aim toward the nearest point in the actual footprint without expanding
    # the top layer (or assuming its first coordinate is the only entrance).
    x, _, z = current
    if plan.runs is not None:
        top_cells = (
            (min(max(x, run.min_x), run.max_x), run.y, run.z) for run in plan.top_runs
        )
    else:
        top_cells = (
            (min(max(x, x0), x1), plan.max_y, min(max(z, z0), z1))
            for x0, x1, z0, z1 in (chunk.bounds() for chunk in plan.chunks)
        )
    nearest = min(top_cells, key=lambda cell: (distance(current, cell), cell))
    return choose_target(
        current,
        seen,
        occupied,
        outward,
        homeward,
        {nearest},
        fuel,
        target_faces=False,
    )


def trim_quarry_survey(seen, current: Cell, home: Cell, occupied: Set[Cell]) -> bool:
    """Keep one return path and recent context while moving the sweep window."""
    if len(seen) < QUARRY_SURVEY_CELLS:
        return True
    homeward = routes(home, seen, occupied)
    if current not in homeward:
        return False
    trail = {key(current)}
    while current != home:
        steps, _ = homeward[current]
        current = next(
            cell
            for cell in neighbors(current)
            if cell in homeward and homeward[cell][0] == steps - 1
        )
        trail.add(key(current))
    if len(trail) >= QUARRY_SURVEY_CELLS - 16:
        return False
    remaining = max(0, QUARRY_SURVEY_CELLS // 2 - len(trail))
    for cell_key in reversed(tuple(seen)):
        if cell_key in trail:
            continue
        if remaining:
            remaining -= 1
        else:
            del seen[cell_key]
    return True
