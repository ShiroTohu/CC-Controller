"""Evaluate live Quarry targets under the controller's hard dig policy."""

from collections.abc import Set

from app.schemas.mining import Cell
from app.schemas.mining_quarry import QuarryPlan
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
