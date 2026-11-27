"""Wire protocol for turtle telemetry. Identity comes from the connection."""

from typing import Literal
from pydantic import BaseModel, Field


class PositionMessage(BaseModel):
    x: int = Field(strict=True, ge=-30000000, le=30000000)
    y: int = Field(strict=True, ge=-2048, le=2048)
    z: int = Field(strict=True, ge=-30000000, le=30000000)
    direction: Literal["north", "east", "south", "west"]
    # Live rendering hint measured on-device; never used for identity or movement.
    turn_duration_ms: int | None = Field(default=None, strict=True, ge=1, le=60000)


class RegisterMessage(PositionMessage):
    label: str = Field(default="", max_length=100)
    type: Literal["turtle", "computer", "pocket"] = "turtle"


class LogMessage(BaseModel):
    level: Literal["debug", "info", "warning", "error"] = "info"
    message: str = Field(min_length=1, max_length=1024)
