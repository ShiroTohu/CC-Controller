"""Deposit approach planning: inspected air only, never incidental excavation."""

from dataclasses import dataclass
from typing import Literal

from app.schemas.mining import Cell
from app.services.mine_planner import choose_target, distance


@dataclass(frozen=True)
class DepositStep:
    kind: Literal["inspect", "move", "unload"]
    target: Cell


def deposit_step(current, deposit, seen, occupied, outward, homeward, fuel):
    if deposit in occupied:
        return None
    if distance(current, deposit) == 1:
        return DepositStep("unload", deposit)
    step = choose_target(current, seen, occupied, outward, homeward, {deposit}, fuel)
    # A target face is a container interaction, not a licence to dig it.
    if step:
        return DepositStep("unload" if step.kind == "dig" else step.kind, step.target)
    return None
