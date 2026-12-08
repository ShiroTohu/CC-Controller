"""Exploration uses the same exact inclusive run encoding as mining areas."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from app.schemas.exploration import WorldPoint
from app.schemas.mining_region import MiningRunRegion, MAX_REGION_CELLS


class SetExplorationRegion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    region: MiningRunRegion | None


JobName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
SurveyMode = Literal["terrain", "exact"]


class CreatePathfindingJob(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: JobName = "Pathfinding Job"
    region: MiningRunRegion | None = None
    survey_mode: SurveyMode = "terrain"


class UpdatePathfindingJob(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Omitted fields retain their values; an explicit null clears only geometry.
    name: JobName = "Pathfinding Job"
    region: MiningRunRegion | None = None
    survey_mode: SurveyMode = "terrain"


class SetPathfindingAssignment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: Annotated[int, Field(strict=True, gt=0)] | None


class PathfindingJobResponse(BaseModel):
    id: int
    name: str
    region: MiningRunRegion | None
    survey_mode: SurveyMode
    computer_ids: list[int]
    active_computer_id: int | None
    active: bool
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
