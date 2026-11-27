"""Computer schemas for API validation."""

from datetime import datetime
from pydantic import BaseModel, Field
from app.schemas.telemetry import FuelValue


class ComputerBase(BaseModel):
    """Base computer schema with shared properties."""

    label: str = Field(default="", max_length=100, description="Computer label/name")
    type: str = Field(
        default="computer",
        max_length=50,
        description="Computer type (computer, turtle, pocket)",
    )
    x: int = Field(..., description="X coordinate")
    y: int = Field(..., description="Y coordinate")
    z: int = Field(..., description="Z coordinate")
    direction: str | None = Field(
        None,
        pattern="^(north|south|east|west|up|down)$",
        description="Computer facing direction",
    )


class ComputerCreate(ComputerBase):
    """Schema for registering a new computer."""

    pass


class ComputerUpdate(BaseModel):
    """Schema for updating a computer. All fields are optional."""

    label: str | None = Field(None, max_length=100)
    type: str | None = Field(None, max_length=50)
    x: int | None = None
    y: int | None = None
    z: int | None = None
    direction: str | None = Field(None, pattern="^(north|south|east|west|up|down)$")


class ComputerResponse(ComputerBase):
    """Schema for computer API responses."""

    id: int
    online: bool = Field(description="Whether the computer is currently connected")
    last_online: datetime = Field(description="Last time the computer was online")
    fuel: FuelValue | None = None

    model_config = {"from_attributes": True}


class ComputerStatusResponse(BaseModel):
    """Schema for computer status information."""

    id: int
    label: str
    online: bool

    model_config = {"from_attributes": True}


class CommandExecuteRequest(BaseModel):
    """Schema for command execution request."""

    command: str = Field(..., min_length=1, description="Lua command to execute")


class CommandExecuteResponse(BaseModel):
    """Schema for command execution response."""

    status: str = Field(description="Execution status")
    computer_id: int = Field(description="Computer ID that executed the command")
    command: str = Field(description="The command that was executed")
