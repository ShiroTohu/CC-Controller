"""Canonical inclusive X intervals for bounded mining regions.

Cells and clipping bounds are (x, y, z). Wire runs are sorted by
(y, z, min_x), with a gap between consecutive runs on the same row.
The index stores one sortable key per interval, never one per cell.
"""

from bisect import bisect_left, bisect_right
from collections.abc import Iterable, Iterator
from functools import cached_property
from heapq import merge
from typing import Annotated, ClassVar

from pydantic import BaseModel, ConfigDict, Field, model_validator

Cell = tuple[int, int, int]
MAX_MINING_RUNS = 16_384
MAX_REGION_CELLS = 65_536
Horizontal = Annotated[int, Field(strict=True, ge=-30_000_000, le=30_000_000)]
Vertical = Annotated[int, Field(strict=True, ge=-64, le=319)]


class MiningRun(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    cell_limit: ClassVar[int | None] = MAX_REGION_CELLS
    y: Vertical
    z: Horizontal
    min_x: Horizontal
    max_x: Horizontal

    @model_validator(mode="after")
    def validate_endpoints(self):
        if self.min_x > self.max_x:
            raise ValueError("Run minimum X must not exceed maximum X")
        if self.cell_limit is not None and self.width > self.cell_limit:
            raise ValueError(f"Run exceeds {self.cell_limit} cells")
        return self

    @property
    def width(self) -> int:
        return self.max_x - self.min_x + 1

    def key(self) -> tuple[int, int, int]:
        return self.y, self.z, self.min_x


MiningRuns = Annotated[
    tuple[MiningRun, ...], Field(min_length=1, max_length=MAX_MINING_RUNS)
]
Interval = tuple[int, int, int, int]  # y, z, min_x, max_x, all inclusive


def merge_intervals(streams: Iterable[Iterable[Interval]]) -> Iterator[Interval]:
    """Union sorted streams, coalescing overlap and adjacency per row."""
    pending = None
    for y, z, lower, upper in merge(*streams):
        if pending is not None:
            py, pz, start, end = pending
            if (py, pz) == (y, z) and lower <= end + 1:
                pending = y, z, start, max(end, upper)
                continue
            yield pending
        pending = y, z, lower, upper
    if pending is not None:
        yield pending


class MiningRunRegion(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    cell_limit: ClassVar[int | None] = MAX_REGION_CELLS
    runs: MiningRuns

    @model_validator(mode="after")
    def validate_runs(self):
        volume = 0
        previous = None
        for run in self.runs:
            if previous is not None and run.key() <= (
                previous.y,
                previous.z,
                previous.max_x + 1,
            ):
                raise ValueError("Runs must be sorted, disjoint, and non-touching")
            volume += run.width
            if self.cell_limit is not None and volume > self.cell_limit:
                raise ValueError(f"Run region exceeds {self.cell_limit} cells")
            previous = run
        return self

    @cached_property
    def volume(self) -> int:
        return sum(run.width for run in self.runs)

    @cached_property
    def _keys(self) -> tuple[tuple[int, int, int], ...]:
        return tuple(run.key() for run in self.runs)

    def run_index(self, cell: Cell) -> int | None:
        x, y, z = cell
        index = bisect_right(self._keys, (y, z, x)) - 1
        if index >= 0:
            run = self.runs[index]
            if run.y == y and run.z == z and x <= run.max_x:
                return index
        return None

    def contains(self, cell: Cell) -> bool:
        return self.run_index(cell) is not None

    def intervals(self) -> Iterator[Interval]:
        for run in self.runs:
            yield run.y, run.z, run.min_x, run.max_x

    def intersects(self, other: "MiningRunRegion") -> bool:
        """Test two canonical regions without materializing their cells."""
        left, right = iter(self.runs), iter(other.runs)
        a, b = next(left, None), next(right, None)
        while a is not None and b is not None:
            if (a.y, a.z, a.max_x) < b.key():
                a = next(left, None)
            elif (b.y, b.z, b.max_x) < a.key():
                b = next(right, None)
            else:
                return True
        return False

    def clipped_runs(self, lower: Cell, upper: Cell) -> Iterator[MiningRun]:
        """Yield the exact intersection with an inclusive box, without expanding."""
        x0, y0, z0 = lower
        x1, y1, z1 = upper
        if x0 > x1 or y0 > y1 or z0 > z1:
            return
        start = bisect_left(self._keys, (y0,))
        end = bisect_left(self._keys, (y1 + 1,))
        for index in range(start, end):
            run = self.runs[index]
            left, right = max(x0, run.min_x), min(x1, run.max_x)
            if z0 <= run.z <= z1 and left <= right:
                yield type(run)(y=run.y, z=run.z, min_x=left, max_x=right)

    def minimum_radius(self, center: Cell) -> int:
        """Minimum Chebyshev distance from a cell to any selected interval."""
        x, y, z = center
        return min(
            max(abs(y - run.y), abs(z - run.z), run.min_x - x, x - run.max_x)
            for run in self.runs
        )
