"""Mine selection, confirmed geometry, and durable progress."""

from collections.abc import Iterator, Mapping
from functools import cached_property
from itertools import product
from types import MappingProxyType
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.exploration import WorldPoint

MAX_EXPLICIT_TARGETS = 256
MAX_CUBOID_CELLS = 16_384
MAX_CUBOIDS = 32
MAX_TARGET_CELLS = MAX_CUBOID_CELLS + MAX_EXPLICIT_TARGETS

Cell = tuple[int, int, int]
BlockType = Annotated[
    str, Field(strict=True, max_length=100, pattern=r"^[a-z0-9_.-]+:[a-z0-9_./-]+$")
]


class MinePoint(WorldPoint):
    model_config = ConfigDict(extra="forbid", frozen=True)

    def cell(self) -> Cell:
        return self.x, self.y, self.z


class MineBlock(MinePoint):
    block_type: BlockType


class MineCuboid(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    lower: MinePoint
    upper: MinePoint
    # None means all permitted block types. An empty selected list is invalid.
    block_types: tuple[BlockType, ...] | None = Field(
        default=None, min_length=1, max_length=MAX_EXPLICIT_TARGETS
    )

    @model_validator(mode="after")
    def validate_bounds(self):
        width, height, depth = (
            upper - lower + 1
            for lower, upper in zip(self.lower.cell(), self.upper.cell())
        )
        if min(width, height, depth) <= 0:
            raise ValueError("Cuboid lower corner must not exceed upper corner")
        if width * height * depth > MAX_CUBOID_CELLS:
            raise ValueError(f"Cuboid exceeds {MAX_CUBOID_CELLS} cells")
        return self

    def contains(self, cell: Cell) -> bool:
        return all(
            lower <= coordinate <= upper
            for lower, coordinate, upper in zip(
                self.lower.cell(), cell, self.upper.cell()
            )
        )

    def matches_type(self, block_type: str) -> bool:
        return self.block_types is None or block_type in self.block_types

    def cells(self) -> Iterator[Cell]:
        return product(
            *(
                range(lower, upper + 1)
                for lower, upper in zip(self.lower.cell(), self.upper.cell())
            )
        )


class MineSelection(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    cuboids: tuple[MineCuboid, ...] = Field(default=(), max_length=MAX_CUBOIDS)
    painted: tuple[MineBlock, ...] = Field(default=(), max_length=MAX_EXPLICIT_TARGETS)
    keep: tuple[MinePoint, ...] = Field(default=(), max_length=MAX_EXPLICIT_TARGETS)
    include_unmapped: bool = Field(default=True, strict=True)

    @cached_property
    def cuboid_cells(self) -> frozenset[Cell]:
        cells = set()
        for cuboid in self.cuboids:
            # Each cuboid has already passed its own constant-time volume check.
            for cell in cuboid.cells():
                cells.add(cell)
                if len(cells) > MAX_CUBOID_CELLS:
                    raise ValueError(f"Cuboid union exceeds {MAX_CUBOID_CELLS} cells")
        return frozenset(cells)

    @cached_property
    def painted_types(self) -> Mapping[Cell, str]:
        types: dict[Cell, str] = {}
        for block in self.painted:
            cell = block.cell()
            if types.setdefault(cell, block.block_type) != block.block_type:
                raise ValueError(f"Conflicting painted block types at {cell}")
        return MappingProxyType(types)

    @cached_property
    def kept_cells(self) -> frozenset[Cell]:
        return frozenset(point.cell() for point in self.keep)

    @model_validator(mode="after")
    def validate_targets(self):
        included_cells = self.cuboid_cells | self.painted_types.keys()
        if not included_cells - self.kept_cells:
            raise ValueError("Mine requires at least one non-kept target cell")
        return self


class MinePlan(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    selection: MineSelection
    # Server-owned confirmation snapshot. The observed type preserves which
    # individual cuboid policies admitted a cell through overlapping boxes.
    admitted: tuple[MineBlock, ...] = Field(default=(), max_length=MAX_CUBOID_CELLS)

    @cached_property
    def admitted_types(self) -> Mapping[Cell, str]:
        return MappingProxyType(
            {block.cell(): block.block_type for block in self.admitted}
        )

    @cached_property
    def target_cells(self) -> frozenset[Cell]:
        cube_cells = (
            self.selection.cuboid_cells
            if self.selection.include_unmapped
            else self.admitted_types.keys()
        )
        return frozenset(
            (cube_cells | self.selection.painted_types.keys())
            - self.selection.kept_cells
        )

    @model_validator(mode="after")
    def validate_admitted_cells(self):
        if self.selection.include_unmapped and self.admitted:
            raise ValueError("Conditional cuboids do not take a frozen snapshot")
        if len(self.admitted) != len(self.admitted_types):
            raise ValueError("Duplicate admitted cells")
        for cell, block_type in self.admitted_types.items():
            if cell in self.selection.kept_cells or not any(
                cube.contains(cell) and cube.matches_type(block_type)
                for cube in self.selection.cuboids
            ):
                raise ValueError(f"Admitted cell {cell} is outside its cuboid policy")
        if not self.target_cells:
            raise ValueError("Mine has no admitted target cells")
        return self


class MineCellProgress(MinePoint):
    outcome: Literal["mined", "skipped"]
    reason: str = Field(default="", max_length=256)


class MineProgress(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Cells without a terminal outcome are unresolved. An uncertain physical
    # action remains in the action journal until reconciled.
    resolved: list[MineCellProgress] = Field(
        default_factory=list, max_length=MAX_TARGET_CELLS
    )


class CreateMine(BaseModel):
    model_config = ConfigDict(extra="forbid")

    computer_id: int = Field(strict=True, gt=0)
    expected_home: MinePoint
    selection: MineSelection


class MineControl(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["pause", "resume", "cancel"]


ProtocolJob = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
JournalID = Annotated[str, Field(pattern=r"^[0-9:]+$", min_length=1, max_length=100)]


class ResolveMineAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job_token: ProtocolJob
    action_token: ProtocolJob | None
    sequence: int = Field(strict=True, gt=0)
    abandon: Literal[True]


Heading = Literal["north", "east", "south", "west"]


class MinePose(MinePoint):
    direction: Heading


class MineReceipt(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job_id: int = Field(strict=True, gt=0)
    sequence: int = Field(strict=True, gt=0)
    # Null only when reading a legacy journal or an old controller message.
    job_token: ProtocolJob | None = None
    action_token: ProtocolJob | None = None
    journal_id: JournalID | None = None


class MineResult(MineReceipt):
    status: Literal["ok", "blocked", "stopped", "uncertain"]
    pose: MinePose
    observed: BlockType | None = None
    # Waterlogged or flowing blocks are never safe route cells.
    hazard: bool = Field(default=False, strict=True)
    unexecuted: Literal["before_native", "fenced_before_start"] | None = None
    rechecked: bool = Field(default=False, strict=True)


class MineTick(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pose: MinePose
    available: bool = Field(strict=True)
    fuel: (
        Annotated[int, Field(strict=True, ge=0, le=1_000_000_000)]
        | Literal["unlimited"]
    )
    free_slots: int = Field(strict=True, ge=0, le=16)
    left: BlockType | None = None
    right: BlockType | None = None
    left_locked: bool = Field(default=False, strict=True)
    right_locked: bool = Field(default=False, strict=True)
    bound_job: int | None = Field(default=None, strict=True, gt=0)
    stop_job: int | None = Field(default=None, strict=True, gt=0)
    stop_run: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    journal_ok: bool = Field(strict=True)
    receipt: MineReceipt | None = None
    result: MineResult | None = None
    probe: str | None = Field(
        default=None, min_length=32, max_length=32, pattern=r"^[0-9a-f]+$"
    )
    boot_id: str | None = Field(
        default=None, min_length=1, max_length=100, pattern=r"^[0-9:]+$"
    )
    journal_protocol: Literal[2] | None = None
    journal_id: JournalID | None = None
    quiescent_for: str | None = Field(
        default=None, pattern=r"^[0-9a-f]{32}:[0-9]{1,10}$"
    )


class MineInstruction(MineReceipt):
    kind: Literal["turn_left", "turn_right", "inspect", "move", "dig"]
    expected: MinePose
    target: MinePoint | None = None
    block_type: BlockType | None = None
    expires_at_ms: int
    boot_id: str | None = None
    run_id: str
    access: bool = False
    previous: MineReceipt | None = None
    return_check: bool = False
