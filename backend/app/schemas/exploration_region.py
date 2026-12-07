"""Exploration uses the same exact inclusive run encoding as mining areas."""

from pydantic import BaseModel, ConfigDict, model_validator
from app.schemas.exploration import WorldPoint
from app.schemas.mining_region import MiningRunRegion, MAX_REGION_CELLS


class SetExplorationRegion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    region: MiningRunRegion | None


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
