from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator
from app.schemas.block import BlockCreate
from app.schemas.telemetry import PositionMessage

ManualAction = Literal[
    "begin",
    "ping",
    "end",
    "forward",
    "back",
    "turnLeft",
    "turnRight",
    "up",
    "down",
    "calibrate",
    "inspect",
]


class CorrectedPosition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x: int = Field(strict=True, ge=-30000000, le=30000000)
    y: int = Field(strict=True, ge=-2048, le=2048)
    z: int = Field(strict=True, ge=-30000000, le=30000000)
    direction: Literal["north", "east", "south", "west"]


class ManualRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: ManualAction
    session_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    position: CorrectedPosition | None = None

    @model_validator(mode="after")
    def validate_session(self):
        if (self.action == "begin") != (self.session_id is None):
            raise ValueError("Only begin omits the manual session ID")
        if (self.action == "calibrate") != (self.position is not None):
            raise ValueError("Only calibrate requires a corrected position")
        return self


class ManualResult(BaseModel):
    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    status: Literal[
        "ready", "ok", "blocked", "released", "busy", "expired", "unsupported", "error"
    ]
    detail: str = Field(default="", max_length=160)
    position: PositionMessage | None = None
    observations: list[BlockCreate] = Field(default_factory=list, max_length=3)
