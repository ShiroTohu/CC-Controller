"""Evaluate live Quarry targets under the controller's hard dig policy."""

from collections.abc import Set

from app.schemas.mining import Cell
from app.schemas.mining_quarry import QuarryPlan
from app.services.mine_planner import Step, choose_target, key, neighbors, routes
from app.services.mining import NEVER_DIG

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
