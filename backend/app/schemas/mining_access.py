"""Exact access proposals and comparable route estimates for Mine and Search."""

from collections.abc import Mapping
from functools import cached_property
from types import MappingProxyType

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.mining import MAX_EXPLICIT_TARGETS, Cell, CreateMine, MineBlock
from app.services.exploration_planner import adjacent
from app.services.terrain import AIR

MAX_ACCESS_DIGS = 128
MAX_CORRIDOR_CELLS = 256
MAX_ACCESS_ROUTE_NODES = 4096


class AccessCorridor(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    # Known air may connect host cells. It does not authorize a dig if it fills.
    cells: tuple[MineBlock, ...] = Field(min_length=1, max_length=MAX_CORRIDOR_CELLS)
    dig_budget: int = Field(strict=True, ge=1, le=MAX_ACCESS_DIGS)

    @cached_property
    def host_types_by_cell(self) -> Mapping[Cell, str]:
        return MappingProxyType(
            {
                block.cell(): block.block_type
                for block in self.cells
                if block.block_type not in AIR
            }
        )

    @model_validator(mode="after")
    def validate_corridor(self):
        remaining = {block.cell() for block in self.cells}
        if len(remaining) != len(self.cells):
            raise ValueError("Duplicate access corridor cells")
        if self.dig_budget > len(self.host_types_by_cell):
            raise ValueError("Access budget exceeds the number of exact host cells")
        frontier = [remaining.pop()]
        while frontier:
            for neighbor in adjacent(frontier.pop()):
                if neighbor in remaining:
                    remaining.remove(neighbor)
                    frontier.append(neighbor)
        if remaining:
            raise ValueError("Access corridor cells must be orthogonally connected")
        return self


class AccessApproval(BaseModel):
    """Server-owned data persisted only after separate corridor confirmation."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    corridor: AccessCorridor
    # Bounded map hints steer inspections. They never count as a verified
    # return path or authorize movement without a fresh inspection.
    air_hints: tuple[Cell, ...] = Field(default=(), max_length=MAX_ACCESS_ROUTE_NODES)

    @cached_property
    def air_cells(self) -> frozenset[Cell]:
        return frozenset(self.air_hints) | {
            block.cell() for block in self.corridor.cells if block.block_type in AIR
        }


class CreateMineWithAccess(CreateMine):
    confirmed_access: AccessCorridor | None = None


class AccessEstimate(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    ore_targets: int = Field(strict=True, ge=1, le=MAX_EXPLICIT_TARGETS)
    moves: int = Field(strict=True, ge=0)
    host_rock_digs: int = Field(strict=True, ge=0, le=MAX_ACCESS_DIGS)


class MiningAccessPreview(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    air_only: AccessEstimate | None = None
    with_corridor: AccessEstimate | None = None
    corridor: AccessCorridor | None = None

    @model_validator(mode="after")
    def validate_estimates(self):
        if self.air_only and self.air_only.host_rock_digs != 0:
            raise ValueError("Air-only estimates cannot include host digs")
        if (self.with_corridor is None) != (self.corridor is None):
            raise ValueError("A corridor estimate requires its exact proposal")
        if (
            self.with_corridor
            and self.corridor
            and not 1 <= self.with_corridor.host_rock_digs <= self.corridor.dig_budget
        ):
            raise ValueError("Corridor estimate must fit the proposed access budget")
        return self
