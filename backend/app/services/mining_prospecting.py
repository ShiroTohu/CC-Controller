"""Fresh-observation prospecting using the existing checked Mine executor.

The square Chebyshev radius is centered on the confirmed turtle home. Only its
single chosen Y grants dig permission. The approach is inspected air only, in
the same X/Z bounds and between home Y and search Y; it never tunnels a shaft.
"""

from fastapi import HTTPException

from app.schemas.mining import MineCuboid, MinePlan, MinePoint, MineSelection
from app.services.mine_planner import (
    MAX_SURVEY_CELLS,
    ORE_TYPES,
    Step,
    key,
    neighbors,
)
from app.services.mining_access import HOST_TYPES


def prospecting_plan(data) -> MinePlan:
    policy = data.policy()
    unsupported = set(policy.ore_types) - ORE_TYPES
    if unsupported:
        raise HTTPException(422, f"Unsupported prospecting ore: {min(unsupported)}")
    x, _, z = policy.center.cell()
    return MinePlan(
        prospecting=policy,
        selection=MineSelection(
            cuboids=(
                MineCuboid(
                    lower=MinePoint(
                        x=x - policy.radius, y=policy.y, z=z - policy.radius
                    ),
                    upper=MinePoint(
                        x=x + policy.radius, y=policy.y, z=z + policy.radius
                    ),
                    block_types=tuple(sorted(HOST_TYPES | set(policy.ore_types))),
                ),
            ),
            include_unmapped=True,
        ),
    )


def matches_prospecting_target(plan, cell, name, occupied, resolved):
    policy = plan.prospecting
    return (
        policy is not None
        and policy.contains(cell)
        and cell not in occupied
        and cell not in resolved
        and (name in HOST_TYPES or name in policy.ore_types)
    )


def choose_prospecting_step(
    plan, current, seen, occupied, resolved, outward, homeward, fuel
):
    """Prefer newly discovered filtered ore, then inspect, then open host rock.

    Every candidate has a verified air route back to home and enough fuel for
    its outward translations, return, and reserve. No map snapshot is consulted.
    Movement and digging are still re-inspected by the native checked executor.
    """
    policy = plan.prospecting
    reached_level = any(cell[1] == policy.y for cell in outward)
    best = None
    for origin, (length, first) in outward.items():
        if (
            not policy.navigation_contains(origin)
            or origin not in homeward
            or fuel < length + homeward[origin][0] + 4
        ):
            continue
        for target in neighbors(origin):
            if target in occupied or not policy.navigation_contains(target):
                continue
            name = seen.get(key(target))
            if (
                name is None
                and len(seen) < MAX_SURVEY_CELLS
                and (not reached_level or policy.contains(target))
            ):
                priority = 1 if policy.contains(target) else 3
                action = Step("inspect", target)
            elif matches_prospecting_target(plan, target, name, occupied, resolved):
                priority = 0 if name in policy.ore_types else 2
                action = Step("dig", target, name)
            else:
                continue
            # Seek the exact Y before surveying sideways on the air-only approach.
            score = priority, length + abs(target[1] - policy.y) * 2, target, origin
            if best is None or score < best[0]:
                best = score, Step("move", first) if length else action
    return best[1] if best else None
