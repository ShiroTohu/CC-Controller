"""Allowlisted program controls, never executable source or shell arguments."""

from typing import Literal
from pydantic import BaseModel, ConfigDict, Field

ProgramState = Literal["idle", "exploring", "pausing", "busy"]
ProgramResult = Literal[
    "accepted",
    "already_running",
    "pausing",
    "idle",
    "busy",
    "expired",
    "unsupported",
    "error",
]


class ProgramRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    program: Literal["explorer"]
    action: Literal["start", "pause"]


class ProgramResultMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    status: ProgramResult


class ProgramResponse(ProgramRequest):
    request_id: str
    computer_id: int
    status: Literal["accepted", "already_running", "pausing", "idle"]
