"""Bounded read-only turtle filesystem protocol."""

from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator


def valid_path(value: str) -> str:
    if (
        not value.startswith("/")
        or len(value.encode("utf-8")) > 512
        or "\\" in value
        or any(ord(c) < 32 or ord(c) == 127 for c in value)
        or (value != "/" and any(p in ("", ".", "..") for p in value[1:].split("/")))
    ):
        raise ValueError("Expected a canonical absolute turtle path")
    return value


class DirectoryQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    path: str = "/"
    offset: int = Field(default=0, strict=True, ge=0, le=10000)

    _path = field_validator("path")(valid_path)


class FileEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=128)
    directory: bool = Field(strict=True)

    @field_validator("name")
    @classmethod
    def safe_name(cls, value):
        if (
            value in (".", "..")
            or any(c in value for c in "/\\")
            or any(ord(c) < 32 or ord(c) == 127 for c in value)
            or len(value.encode("utf-8")) > 128
        ):
            raise ValueError("Invalid directory entry")
        return value


class DirectoryResult(DirectoryQuery):
    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    status: Literal["ok", "not_directory", "unavailable", "expired", "too_large"]
    entries: list[FileEntry] = Field(default_factory=list, max_length=16)
    next_offset: int | None = Field(default=None, strict=True, ge=1, le=10000)


class FileQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    path: str
    _path = field_validator("path")(valid_path)


class FileChunk(FileQuery):
    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    status: Literal[
        "ok", "not_file", "forbidden", "unavailable", "expired", "too_large"
    ]
    offset: int = Field(default=0, strict=True, ge=0, le=65536)
    size: int = Field(default=0, strict=True, ge=0, le=65536)
    data_hex: str = Field(default="", max_length=8192, pattern=r"^(?:[0-9a-f]{2})*$")


class FileResponse(FileQuery):
    content: str
