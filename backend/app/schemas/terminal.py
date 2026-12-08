"""One-shot ComputerCraft shell protocol. Results are private to the requester."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class TerminalRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    command: str = Field(strict=True, min_length=1, max_length=512)

    @field_validator("command")
    @classmethod
    def validate_line(cls, value: str) -> str:
        if any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError("Enter one line without control characters")
        if len(value.encode("utf-8")) > 512:
            raise ValueError("Command exceeds 512 bytes")
        if not value.strip():
            raise ValueError("Enter a command")
        return value.strip()


class TerminalResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    status: Literal["ok", "error", "timeout", "busy", "expired"]
    output: str = Field(default="", strict=True, max_length=2048)
    truncated: bool = Field(default=False, strict=True)
