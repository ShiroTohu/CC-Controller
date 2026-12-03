"""Bounded chunk selections and Quarry's per-job type policy."""

from collections.abc import Iterator
from functools import cached_property

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.mining import MAX_EXPLICIT_TARGETS, BlockType, Cell, MinePoint

CHUNK_SIZE = 16
CHUNK_AREA = CHUNK_SIZE**2
MAX_QUARRY_CELLS = 65_536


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


class MiningChunkVolume(BaseModel):
    """Exact horizontal footprint; Search can use disconnected chunks."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    chunks: tuple[MiningChunk, ...] = Field(
        min_length=1, max_length=MAX_QUARRY_CELLS // CHUNK_AREA
    )
    min_y: int = Field(strict=True, ge=-64, le=319)
    max_y: int = Field(strict=True, ge=-64, le=319)

    @cached_property
    def chunk_keys(self) -> frozenset[tuple[int, int]]:
        return frozenset(chunk.key() for chunk in self.chunks)

    @property
    def volume(self) -> int:
        return len(self.chunks) * CHUNK_AREA * (self.max_y - self.min_y + 1)

    @model_validator(mode="after")
    def validate_volume(self):
        if self.min_y > self.max_y:
            raise ValueError("Minimum Y must not exceed maximum Y")
        if self.volume > MAX_QUARRY_CELLS:
            raise ValueError(f"Chunk selection exceeds {MAX_QUARRY_CELLS} cells")
        if len(self.chunk_keys) != len(self.chunks):
            raise ValueError("Duplicate chunks in selection")
        return self

    def contains(self, cell: Cell) -> bool:
        x, y, z = cell
        return (
            self.min_y <= y <= self.max_y
            and (x // CHUNK_SIZE, z // CHUNK_SIZE) in self.chunk_keys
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


class QuarryPlan(MiningChunkVolume):
    block_policy: QuarryBlockPolicy = Field(default_factory=QuarryBlockPolicy)

    @model_validator(mode="after")
    def validate_connected_footprint(self):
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
        """Sweep by descending Y, ascending chunk X/Z, then local X/Z."""
        bounds = [chunk.bounds() for chunk in sorted(self.chunks, key=MiningChunk.key)]
        for y in range(self.max_y, self.min_y - 1, -1):
            for x0, x1, z0, z1 in bounds:
                for x in range(x0, x1 + 1):
                    for z in range(z0, z1 + 1):
                        yield x, y, z

    @cached_property
    def ordered_chunks(self) -> tuple[MiningChunk, ...]:
        return tuple(sorted(self.chunks, key=MiningChunk.key))

    def cell_at(self, index: int) -> Cell | None:
        """Resolve the persisted sweep cursor without expanding the footprint."""
        if not 0 <= index < self.volume:
            return None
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
        offset = self.chunk_offsets.get((x // CHUNK_SIZE, z // CHUNK_SIZE))
        if y != self.max_y or offset is None:
            return None
        return offset + (x % CHUNK_SIZE) * CHUNK_SIZE + z % CHUNK_SIZE


class CreateQuarry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    computer_id: int = Field(strict=True, gt=0)
    expected_home: MinePoint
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
        width = len(plan.chunks) * CHUNK_AREA
        layer, offset = divmod(self.cursor, width)
        return plan.cell_at(layer * width + (offset + (self.start_offset or 0)) % width)
