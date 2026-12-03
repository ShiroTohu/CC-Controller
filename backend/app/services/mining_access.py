"""Validate separately confirmed access against observed and live terrain."""

from collections.abc import Mapping, Set

from app.schemas.mining import Cell
from app.schemas.mining_access import AccessApproval, AccessCorridor
from app.services.mining import NEVER_DIG


def approve_access_corridor(
    proposed: AccessCorridor,
    *,
    observed_types: Mapping[Cell, str],
    permitted_host_types: Set[str],
    kept_cells: Set[Cell],
    protected_cells: Set[Cell],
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
    return AccessApproval(corridor=proposed)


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
