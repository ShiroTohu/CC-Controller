from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from app.schemas.block import BlockCreate
from app.schemas.telemetry import PositionMessage


class WorldPoint(BaseModel):
    x: int = Field(strict=True, ge=-30000000, le=30000000)
    y: int = Field(strict=True, ge=-64, le=319)
    z: int = Field(strict=True, ge=-30000000, le=30000000)


class ImportedVisit(WorldPoint):
    scanned: bool = False


class GeoSweep(BaseModel):
    """One occupied bit per cell, in x/y/z order with z varying fastest."""

    model_config = ConfigDict(extra="forbid")
    radius: int = Field(strict=True, ge=1, le=16)
    # Scoped scanners without a reliable occupancy mask can still report blocks.
    occupied: str | None = Field(
        default=None, min_length=8, max_length=8986, pattern=r"^[0-9a-f]+$"
    )

    @model_validator(mode="after")
    def check_volume(self):
        side = self.radius * 2 + 1
        if self.occupied is not None and len(self.occupied) != 2 * ((side**3 + 7) // 8):
            raise ValueError("Geo Scanner occupancy size does not match its radius")
        return self


class ExplorationResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    command_id: int = Field(strict=True, ge=0)
    success: bool = Field(strict=True)
    observations: list[BlockCreate] = Field(default_factory=list, max_length=6)
    geo: GeoSweep | None = None


class GeoScanBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    run: str = Field(min_length=1, max_length=100, pattern=r"^[a-zA-Z0-9:._-]+$")
    center: WorldPoint
    radius: int = Field(strict=True, ge=1, le=16)
    command_id: int | None = Field(default=None, strict=True, ge=0, le=2147483647)
    observations: list[BlockCreate] = Field(min_length=1, max_length=64)


class ExplorationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["start", "step", "import", "pause"]
    run: str = Field(min_length=1, max_length=100, pattern=r"^[a-zA-Z0-9:._-]+$")
    sequence: int = Field(strict=True, ge=0, le=2147483647)
    pose: PositionMessage
    fuel: int | Literal["unlimited"]
    home: WorldPoint | None = None
    set_home: bool = Field(default=False, strict=True)
    region_protocol: Literal[1] | None = None
    result: ExplorationResult | None = None
    visits: list[ImportedVisit] = Field(default_factory=list, max_length=128)
    final: bool = False

    @field_validator("fuel", mode="before")
    @classmethod
    def valid_fuel(cls, value):
        if value == "unlimited" or (type(value) is int and 0 <= value <= 1000000000):
            return value
        raise ValueError("Expected a nonnegative integer fuel level or unlimited")
