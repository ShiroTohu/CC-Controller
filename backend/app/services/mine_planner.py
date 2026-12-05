"""Bounded routing over air reported by this Mine executor."""

from collections import deque
from dataclasses import dataclass
from typing import Literal

from app.schemas.mining import Cell
from app.services.terrain import AIR

# Deliberately excludes containers, devices, gravity blocks and decorative blocks.
_STONE = (
    "stone",
    "cobblestone",
    "granite",
    "diorite",
    "andesite",
    "deepslate",
    "cobbled_deepslate",
    "tuff",
    "calcite",
    "dripstone_block",
    "dirt",
    "coarse_dirt",
    "rooted_dirt",
    "grass_block",
    "clay",
    "sandstone",
    "red_sandstone",
    "netherrack",
    "blackstone",
    "basalt",
    "smooth_basalt",
    "end_stone",
)
_ORES = ("coal", "iron", "copper", "gold", "redstone", "emerald", "lapis", "diamond")
ORE_TYPES = frozenset(
    "minecraft:" + identifier
    for identifier in (
        *(ore + "_ore" for ore in _ORES),
        *("deepslate_" + ore + "_ore" for ore in _ORES),
        "nether_gold_ore",
        "nether_quartz_ore",
        "ancient_debris",
    )
)
PERMITTED_TYPES = ORE_TYPES | frozenset(
    "minecraft:" + identifier for identifier in _STONE
)
HEADINGS = ("north", "east", "south", "west")
OFFSETS = ((0, 0, -1), (1, 0, 0), (0, 0, 1), (-1, 0, 0), (0, 1, 0), (0, -1, 0))
MAX_SURVEY_CELLS = 32_768


@dataclass(frozen=True)
class Step:
    kind: Literal["inspect", "move", "dig"]
    target: Cell
    block_type: str | None = None


def neighbors(cell: Cell):
    x, y, z = cell
    for dx, dy, dz in OFFSETS:
        other = x + dx, y + dy, z + dz
        if (
            abs(other[0]) <= 30_000_000
            and -64 <= other[1] <= 319
            and abs(other[2]) <= 30_000_000
        ):
            yield other


def key(cell: Cell) -> str:
    return ",".join(map(str, cell))


def distance(a: Cell, b: Cell) -> int:
    return sum(abs(x - y) for x, y in zip(a, b))


def routes(current: Cell, seen: dict[str, str], occupied: set[Cell]):
    """Return (distance, first translation) for bounded live-observed air."""
    paths = {current: (0, current)}
    queue = deque([current])
    while queue:
        origin = queue.popleft()
        length, first = paths[origin]
        for target in neighbors(origin):
            if (
                target not in paths
                and target not in occupied
                and seen.get(key(target)) in AIR
            ):
                paths[target] = (length + 1, first if length else target)
                queue.append(target)
    return paths


def choose_target(
    current,
    seen,
    occupied,
    outward,
    homeward,
    targets,
    fuel,
    *,
    survey_frontier=True,
    target_faces=True,
):
    # First prefer reachable target faces. If none are known, survey frontier
    # cells near the nearest unresolved target without doing incidental digs.
    nearest = (
        min(targets, key=lambda cell: (distance(current, cell), cell))
        if survey_frontier
        else None
    )
    frontier = None
    surveying = len(seen) < MAX_SURVEY_CELLS
    for origin, (length, first) in outward.items():
        if origin not in homeward or fuel < length + homeward[origin][0] + 2:
            continue
        for target in neighbors(origin):
            if target in occupied:
                continue
            name = seen.get(key(target))
            if target_faces and target in targets and (name is not None or surveying):
                if length:
                    return Step("move", first)
                return Step("inspect" if name is None else "dig", target, name)
            if name is None and surveying and nearest is not None:
                # The boundary is also a search limit: don't survey an entire
                # world for a route around a wall.
                detour = distance(target, nearest)
                if detour > distance(current, nearest) + 12:
                    continue
                score = length + detour, detour, target, origin
                if frontier is None or score < frontier[0]:
                    frontier = (
                        score,
                        Step("move", first) if length else Step("inspect", target),
                    )
    return frontier[1] if frontier else None


def facing(current: Cell, target: Cell) -> str | None:
    offset = tuple(b - a for a, b in zip(current, target))
    if offset in OFFSETS[:4]:
        return HEADINGS[OFFSETS.index(offset)]
    return None
