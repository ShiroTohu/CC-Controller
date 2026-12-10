"""Bounded stationary Geo Scanner browser and controller messages."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.mining import BlockType, MinePoint
from app.schemas.mining_search import SearchSelection

MAX_SCAN_RADIUS = 16
MAX_SCAN_ROWS = 64


class StationaryScanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    computer_id: int = Field(strict=True, ge=1, le=2**31 - 1)
    selection: SearchSelection = Field(
        description="Canonical runs or legacy chunks with inclusive Y bounds"
    )


class ScanPose(MinePoint):
    direction: Literal["north", "east", "south", "west"]


class ScanObservation(MinePoint):
    name: BlockType


class StationaryScanResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    status: Literal[
        "ok",
        "busy",
        "expired",
        "stale",
        "missing",
        "unsupported",
        "cooldown",
        "fuel",
        "range",
        "error",
    ]
    pose: ScanPose | None = None
    radius: int | None = Field(default=None, strict=True, ge=1, le=MAX_SCAN_RADIUS)
    observations: tuple[ScanObservation, ...] = Field(
        default=(), max_length=MAX_SCAN_ROWS
    )
    cooldown_ms: int | None = Field(default=None, strict=True, ge=1, le=3_600_000)

    @model_validator(mode="after")
    def check_result(self):
        if self.status == "ok":
            if self.pose is None or self.radius is None or self.cooldown_ms is not None:
                raise ValueError("Scan success requires pose and radius")
        elif self.pose is not None or self.radius is not None or self.observations:
            raise ValueError("Rejected scans cannot contain observations")
        elif self.cooldown_ms is not None and self.status != "cooldown":
            raise ValueError("Only a cooldown result can report a cooldown interval")
        return self


class StationaryScanSummary(BaseModel):
    source: Literal["geo_scanner"] = "geo_scanner"
    surveyed_cells: int
    observed_ore: int
    radius: int
    center: MinePoint


class ManualScanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_id: str = Field(pattern=r"^[a-f0-9]{32}$")


class ManualScanSummary(BaseModel):
    """The sweep has finished; observations are uploaded in the background."""

    radius: int
    center: MinePoint
