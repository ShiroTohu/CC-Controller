"""Bounded turtle filesystem protocol."""

from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

FILE_LIMIT = 65536
CONTROLLER_FILES = {
    "startup.lua",
    "main.lua",
    "update.lua",
    ".controller-version.json",
    ".controller-installer.lua",
    ".controller-mine-reservation.json",
    ".controller-mine-action.json",
    ".controller-mine-result.json",
    "position.json",
    "exploration.json",
    "exploration.json.bak",
    "exploration.json.tmp",
}


def valid_path(value: str) -> str:
    parts = value[1:].split("/") if value != "/" else []
    if (
        not value.startswith("/")
        or len(value.encode("utf-8")) > 512
        or any(c in value for c in '\\"*:<>?|')
        or any(ord(c) < 32 or ord(c) == 127 for c in value)
        or any(not p or p != p.strip() or p.endswith(".") for p in parts)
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


def protected_path(path: str) -> bool:
    parts = path.lower()[1:].split("/")
    return (
        parts[0] in ("controller", "rom")
        or (len(parts) == 1 and parts[0] in CONTROLLER_FILES)
        or "credentials.json" in parts
    )


class NamedFileEdit(FileQuery):
    action: Literal["create_file", "create_folder", "rename"]
    name: str = Field(min_length=1, max_length=128)

    @property
    def destination(self) -> str:
        parent = self.path.rsplit("/", 1)[0] if self.action == "rename" else self.path
        return f"{parent.rstrip('/')}/{self.name}"

    @model_validator(mode="after")
    def validate_destination(self):
        if "/" in self.name or len(self.name.encode("utf-8")) > 128:
            raise ValueError("Expected a single file or folder name")
        if self.action == "rename" and self.path == "/":
            raise ValueError("Cannot rename the filesystem root")
        valid_path(self.destination)
        return self


class EditableFile(FileQuery):
    @field_validator("path")
    @classmethod
    def file_only(cls, value):
        if value == "/":
            raise ValueError("Expected a file path")
        return value


class DeleteFile(EditableFile):
    action: Literal["delete"]


class SaveFile(EditableFile):
    action: Literal["save"]
    content: str = Field(max_length=FILE_LIMIT)
    previous: str = Field(max_length=FILE_LIMIT)

    @field_validator("content", "previous")
    @classmethod
    def bounded_text(cls, value):
        if "\x00" in value or len(value.encode("utf-8")) > FILE_LIMIT:
            raise ValueError("Expected UTF-8 text up to 64 KiB")
        return value


FileEdit = Annotated[
    NamedFileEdit | SaveFile | DeleteFile, Field(discriminator="action")
]


class FileEditResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    status: Literal[
        "ok", "expired", "forbidden", "exists", "missing", "conflict", "unavailable"
    ]
