from typing import Literal
from pydantic import BaseModel, Field, model_validator

GPS_OFFSETS = {
    "center": (0, 0, 0),
    "east": (8, 0, 0),
    "south": (0, 0, 8),
    "above": (0, 8, 0),
}


class GPSRotationRequest(BaseModel):
    rotation: Literal[0, 90, 180, 270]
    expected_revision: int = Field(strict=True, ge=0)


class GPSConfigResult(BaseModel):
    setup_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    revision: int = Field(strict=True, ge=1)


class GPSCenter(BaseModel):
    x: int = Field(strict=True, ge=-30000000, le=30000000)
    y: int = Field(strict=True, ge=-2048, le=2048)
    z: int = Field(strict=True, ge=-30000000, le=30000000)


class GPSLayout(BaseModel):
    center: GPSCenter
    role: Literal["center", "east", "south", "above"]
    rotation: Literal[0, 90, 180, 270] = 0

    def position(self):
        dx, dy, dz = GPS_OFFSETS[self.role]
        for _ in range(self.rotation // 90):
            dx, dz = -dz, dx
        return {
            axis: getattr(self.center, axis) + delta
            for axis, delta in zip(("x", "y", "z"), (dx, dy, dz))
        }

    @model_validator(mode="after")
    def validate_position(self):
        GPSCenter.model_validate(self.position())
        return self
