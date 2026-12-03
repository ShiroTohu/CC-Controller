from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator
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
]


class ManualRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: ManualAction
    session_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")

    @model_validator(mode="after")
    def validate_session(self):
        if (self.action == "begin") != (self.session_id is None):
            raise ValueError("Only begin omits the manual session ID")
        return self


class ManualResult(BaseModel):
    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    status: Literal[
        "ready", "ok", "blocked", "released", "busy", "expired", "unsupported", "error"
    ]
    detail: str = Field(default="", max_length=160)
    position: PositionMessage | None = None
