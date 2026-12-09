"""Compact cuboid bounds and exact masks for Pathfinding regions."""

from typing import Annotated, ClassVar, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    TypeAdapter,
    model_validator,
)
from app.schemas.exploration import WorldPoint
from app.schemas.mining_region import (
    Cell,
    MAX_MINING_RUNS,
    MAX_REGION_CELLS,
    MiningRun,
    MiningRunRegion,
)


class ExplorationRun(MiningRun):
    cell_limit: ClassVar[int | None] = None


class ExplorationRunRegion(MiningRunRegion):
    """Canonical exact bounds whose cost depends on intervals, not block count."""

    cell_limit: ClassVar[int | None] = None
    runs: tuple[ExplorationRun, ...] = Field(min_length=1, max_length=MAX_MINING_RUNS)


class ExplorationCube(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    lower: WorldPoint
    upper: WorldPoint

    @model_validator(mode="after")
    def ordered_bounds(self):
        if any(getattr(self.lower, axis) > getattr(self.upper, axis) for axis in "xyz"):
            raise ValueError("Cube lower coordinates must not exceed upper coordinates")
        return self

    @property
    def volume(self) -> int:
        return (
            (self.upper.x - self.lower.x + 1)
            * (self.upper.y - self.lower.y + 1)
            * (self.upper.z - self.lower.z + 1)
        )

    def contains(self, cell: Cell) -> bool:
        x, y, z = cell
        return (
            self.lower.x <= x <= self.upper.x
            and self.lower.y <= y <= self.upper.y
            and self.lower.z <= z <= self.upper.z
        )


class ExplorationBounds(BaseModel):
    """A union of authored cuboids and an optional exact mask from custom shapes."""

    model_config = ConfigDict(extra="forbid")
    boxes: tuple[ExplorationCube, ...] = Field(min_length=1, max_length=32)
    mesh: ExplorationRunRegion | None = None

    def contains(self, cell: Cell) -> bool:
        return any(box.contains(cell) for box in self.boxes) or (
            self.mesh is not None and self.mesh.contains(cell)
        )


ExplorationRegionData = ExplorationBounds | ExplorationRunRegion
REGION_ADAPTER = TypeAdapter(ExplorationRegionData)


class SetExplorationRegion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    region: ExplorationRegionData | None


class ExplorationLimits(BaseModel):
    model_config = ConfigDict(extra="forbid")
    exploration_run_minutes: int = Field(strict=True, ge=0, le=2_147_483_647)
    exploration_cube_cells: int = Field(strict=True, ge=0, le=2_147_483_647)


JobName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
SurveyMode = Literal["terrain", "exact"]


class CreatePathfindingJob(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: JobName = "Pathfinding Job"
    region: ExplorationRegionData | None = None
    survey_mode: SurveyMode = "terrain"
    use_geo_scanner: bool = Field(default=True, strict=True)


class UpdatePathfindingJob(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Omitted fields retain their values; an explicit null clears only geometry.
    name: JobName = "Pathfinding Job"
    region: ExplorationRegionData | None = None
    survey_mode: SurveyMode = "terrain"
    use_geo_scanner: bool = Field(default=True, strict=True)


class SetPathfindingAssignment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: Annotated[int, Field(strict=True, gt=0)] | None


class SplitPathfindingCube(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cube: ExplorationCube
    expected_boxes: tuple[ExplorationCube, ...] = Field(max_length=32)


class PathfindingJobResponse(BaseModel):
    id: int
    name: str
    region: ExplorationRegionData | None
    survey_mode: SurveyMode
    use_geo_scanner: bool
    supports_cube_bounds: bool = True
    computer_ids: list[int]
    active_computer_id: int | None
    paused_computer_ids: list[int]
    active: bool
    completed: bool
    can_edit: bool


class FillExplorationGap(BaseModel):
    model_config = ConfigDict(extra="forbid")
    seed: WorldPoint
    lower: WorldPoint
    upper: WorldPoint
    layer_only: bool = False

    @model_validator(mode="after")
    def bounded(self):
        volume = 1
        for axis in ("x", "y", "z"):
            low, high = getattr(self.lower, axis), getattr(self.upper, axis)
            if axis == "y" and self.layer_only:
                if low != self.seed.y or high != self.seed.y:
                    raise ValueError("Layer Fill bounds must use the seed Y")
                continue
            if low >= high or not low < getattr(self.seed, axis) < high:
                raise ValueError("Seed must be strictly inside the fill bounds")
            volume *= high - low + 1
        if volume > MAX_REGION_CELLS:
            raise ValueError(f"Fill bounds exceed {MAX_REGION_CELLS} cells")
        return self
