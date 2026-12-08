"""Allowlisted program controls, never executable source or shell arguments."""

from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator

ProgramState = Literal["idle", "exploring", "pausing", "busy", "manual"]
ProgramResult = Literal[
    "accepted",
    "already_running",
    "pausing",
    "idle",
    "busy",
    "expired",
    "unsupported",
    "error",
    "locked",
    "stale_items",
    "no_space",
    "invalid_upgrade",
]


class ExplorerControl(BaseModel):
    model_config = ConfigDict(extra="forbid")
    program: Literal["explorer"]
    action: Literal["start", "pause"]


class ProgramRequest(ExplorerControl):
    pathfinding_job_id: Annotated[int, Field(strict=True, gt=0)] | None = None


class ProgramResultMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    status: ProgramResult


class ProgramResponse(ExplorerControl):
    request_id: str
    computer_id: int
    status: Literal["accepted", "already_running", "pausing", "idle"]


class ComputerSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    computer_ids: list[Annotated[int, Field(strict=True, gt=0)]] = Field(
        min_length=1, max_length=50
    )

    @field_validator("computer_ids")
    @classmethod
    def unique_ids(cls, value):
        if len(value) != len(set(value)):
            raise ValueError("Select each turtle only once")
        return value


class BatchProgramRequest(ExplorerControl, ComputerSelection):
    pass


class BatchProgramResult(BaseModel):
    computer_id: int
    status: Literal["accepted", "already_running", "pausing", "idle", "error"]
    request_id: str | None = None
    detail: str | None = None
    status_code: int | None = None


class BatchProgramResponse(ProgramRequest):
    results: list[BatchProgramResult]


class ControllerUpdateResult(BatchProgramResult):
    status: Literal["accepted", "already_running", "error"]
    retry_after: int | None = None


class BatchControllerUpdateResponse(BaseModel):
    results: list[ControllerUpdateResult]
