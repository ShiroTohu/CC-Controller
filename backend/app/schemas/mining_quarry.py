"""Exact or legacy chunk selections and Quarry's persisted cursor."""

from bisect import bisect_right
from collections.abc import Iterator
from functools import cached_property
from itertools import accumulate, takewhile

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.job_name import JobName
from app.schemas.mining import MAX_EXPLICIT_TARGETS, BlockType, Cell, MinePoint
from app.schemas.mining_region import (
    MAX_REGION_CELLS,
    MiningRun,
    MiningRunRegion,
    MiningRuns,
    Vertical,
)

CHUNK_SIZE = 16
CHUNK_AREA = CHUNK_SIZE**2
MAX_QUARRY_CELLS = MAX_REGION_CELLS


class MiningChunk(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    # Whole chunks must fit within the same X/Z limits as MinePoint.
    x: int = Field(strict=True, ge=-1_875_000, le=1_874_999)
    z: int = Field(strict=True, ge=-1_875_000, le=1_874_999)

    def key(self) -> tuple[int, int]:
        return self.x, self.z

    def bounds(self) -> tuple[int, int, int, int]:
        x, z = self.x * CHUNK_SIZE, self.z * CHUNK_SIZE
        return x, x + CHUNK_SIZE - 1, z, z + CHUNK_SIZE - 1


class MiningVolume(BaseModel):
    """One bounded geometry variant, with legacy chunks kept on the wire."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    chunks: tuple[MiningChunk, ...] | None = Field(
        default=None,
        min_length=1,
        max_length=MAX_QUARRY_CELLS // CHUNK_AREA,
        exclude_if=lambda value: value is None,
    )
    min_y: Vertical | None = Field(default=None, exclude_if=lambda value: value is None)
    max_y: Vertical | None = Field(default=None, exclude_if=lambda value: value is None)
    runs: MiningRuns | None = Field(
        default=None, exclude_if=lambda value: value is None
    )

    @cached_property
    def run_region(self) -> MiningRunRegion | None:
        return MiningRunRegion(runs=self.runs) if self.runs is not None else None

    @cached_property
    def chunk_keys(self) -> frozenset[tuple[int, int]]:
        return frozenset(chunk.key() for chunk in self.chunks or ())

    @property
    def volume(self) -> int:
        if self.run_region is not None:
            return self.run_region.volume
        return len(self.chunks) * CHUNK_AREA * (self.max_y - self.min_y + 1)

    @model_validator(mode="after")
    def validate_volume(self):
        legacy_fields = {"chunks", "min_y", "max_y"} & self.model_fields_set
        if self.runs is not None and not legacy_fields:
            # Validate the run caps and canonical order before consumers use it.
            self.run_region
            return self
        if "runs" in self.model_fields_set or any(
            value is None for value in (self.chunks, self.min_y, self.max_y)
        ):
            raise ValueError("Supply either runs or chunks with minimum and maximum Y")
        if self.min_y > self.max_y:
            raise ValueError("Minimum Y must not exceed maximum Y")
        if self.volume > MAX_QUARRY_CELLS:
            raise ValueError(f"Chunk selection exceeds {MAX_QUARRY_CELLS} cells")
        if len(self.chunk_keys) != len(self.chunks):
            raise ValueError("Duplicate chunks in selection")
        return self

    def contains(self, cell: Cell) -> bool:
        if self.run_region is not None:
            return self.run_region.contains(cell)
        x, y, z = cell
        return (
            self.min_y <= y <= self.max_y
            and (x // CHUNK_SIZE, z // CHUNK_SIZE) in self.chunk_keys
        )

    def overlaps(self, other: "MiningVolume") -> bool:
        if self.run_region is not None and other.run_region is not None:
            return self.run_region.intersects(other.run_region)
        if self.run_region is None and other.run_region is None:
            return (
                self.min_y <= other.max_y
                and other.min_y <= self.max_y
                and not self.chunk_keys.isdisjoint(other.chunk_keys)
            )
        exact, legacy = (self, other) if self.runs is not None else (other, self)
        return any(
            (chunk_x, run.z // CHUNK_SIZE) in legacy.chunk_keys
            for run in exact.runs
            if legacy.min_y <= run.y <= legacy.max_y
            for chunk_x in range(run.min_x // CHUNK_SIZE, run.max_x // CHUNK_SIZE + 1)
        )


class QuarryBlockPolicy(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    # Additions augment the default types; exclusions always win.
    include: frozenset[BlockType] = Field(
        default=frozenset(), max_length=MAX_EXPLICIT_TARGETS
    )
    exclude: frozenset[BlockType] = Field(
        default=frozenset(), max_length=MAX_EXPLICIT_TARGETS
    )


class QuarryPlan(MiningVolume):
    block_policy: QuarryBlockPolicy = Field(default_factory=QuarryBlockPolicy)

    @model_validator(mode="after")
    def validate_connected_footprint(self):
        if self.runs is not None:
            return self
        remaining = set(self.chunk_keys)
        frontier = [remaining.pop()]
        while frontier:
            x, z = frontier.pop()
            for other in ((x - 1, z), (x + 1, z), (x, z - 1), (x, z + 1)):
                if other in remaining:
                    remaining.remove(other)
                    frontier.append(other)
        if remaining:
            raise ValueError(
                "Quarry chunks must share edges in one connected footprint"
            )
        return self

    def cells(self) -> Iterator[Cell]:
        """Sweep top-down; legacy plans retain chunk/local X/Z ordering."""
        if self.runs is not None:
            for run in self._sweep_runs:
                for x in range(run.min_x, run.max_x + 1):
                    yield x, run.y, run.z
            return
        bounds = [chunk.bounds() for chunk in self.ordered_chunks]
        for y in range(self.max_y, self.min_y - 1, -1):
            for x0, x1, z0, z1 in bounds:
                for x in range(x0, x1 + 1):
                    for z in range(z0, z1 + 1):
                        yield x, y, z

    @cached_property
    def ordered_chunks(self) -> tuple[MiningChunk, ...]:
        return tuple(sorted(self.chunks, key=MiningChunk.key))

    @cached_property
    def _sweep_runs(self) -> tuple[MiningRun, ...]:
        return tuple(sorted(self.runs, key=lambda run: (-run.y, run.z, run.min_x)))

    @cached_property
    def _run_ends(self) -> tuple[int, ...]:
        # Each cumulative end is exclusive. Lookup is independent of run width.
        return tuple(accumulate(run.width for run in self._sweep_runs))

    @cached_property
    def top_runs(self) -> tuple[MiningRun, ...]:
        if self.runs is None:
            return ()
        return tuple(takewhile(lambda run: run.y == self.runs[-1].y, self._sweep_runs))

    @cached_property
    def top_width(self) -> int:
        if self.runs is not None:
            return self._run_ends[len(self.top_runs) - 1]
        return len(self.chunks) * CHUNK_AREA

    def cell_at(self, index: int) -> Cell | None:
        """Resolve the persisted sweep cursor without expanding the footprint."""
        if not 0 <= index < self.volume:
            return None
        if self.runs is not None:
            run_index = bisect_right(self._run_ends, index)
            run = self._sweep_runs[run_index]
            start = self._run_ends[run_index - 1] if run_index else 0
            return run.min_x + index - start, run.y, run.z
        chunk_offset, local = divmod(index, CHUNK_AREA)
        layer, chunk_index = divmod(chunk_offset, len(self.ordered_chunks))
        chunk = self.ordered_chunks[chunk_index]
        x, z = divmod(local, CHUNK_SIZE)
        return chunk.x * CHUNK_SIZE + x, self.max_y - layer, chunk.z * CHUNK_SIZE + z

    @cached_property
    def chunk_offsets(self) -> dict[tuple[int, int], int]:
        return {
            chunk.key(): index * CHUNK_AREA
            for index, chunk in enumerate(self.ordered_chunks)
        }

    def top_offset(self, cell: Cell) -> int | None:
        x, y, z = cell
        if self.run_region is not None:
            if y != self.runs[-1].y:
                return None
            index = self.run_region.run_index(cell)
            if index is None:
                return None
            # The highest layer is last in wire order and first in sweep order.
            index -= len(self.runs) - len(self.top_runs)
            start = self._run_ends[index - 1] if index else 0
            return start + x - self.top_runs[index].min_x
        offset = self.chunk_offsets.get((x // CHUNK_SIZE, z // CHUNK_SIZE))
        if y != self.max_y or offset is None:
            return None
        return offset + (x % CHUNK_SIZE) * CHUNK_SIZE + z % CHUNK_SIZE


class CreateQuarry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    computer_id: int = Field(strict=True, gt=0)
    name: JobName | None = None
    expected_home: MinePoint
    deposit_point: MinePoint | None = None
    plan: QuarryPlan


class QuarryProgress(BaseModel):
    """A resolved sweep prefix plus the one cell currently being checked."""

    clear: int = Field(default=0, ge=0, le=MAX_QUARRY_CELLS)
    protected: int = Field(default=0, ge=0, le=MAX_QUARRY_CELLS)
    candidate: BlockType | None = None
    excavated: bool = False
    ambiguous_dig: bool = False
    approach_inspections: int = Field(default=0, ge=0)
    start_offset: int | None = Field(default=None, ge=0, lt=MAX_QUARRY_CELLS)
    entry_hint: Cell | None = None
    approach_hint: tuple[Cell, ...] = Field(default=(), max_length=48)

    @property
    def cursor(self) -> int:
        return self.clear + self.protected

    def next_cell(self, plan: QuarryPlan) -> Cell | None:
        width = plan.top_width
        if plan.runs is not None and self.cursor >= width:
            return plan.cell_at(self.cursor)
        layer, offset = divmod(self.cursor, width)
        return plan.cell_at(layer * width + (offset + (self.start_offset or 0)) % width)
