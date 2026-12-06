"""Portable, account-private map/folder archive. Never accepts device credentials."""

from datetime import datetime
from typing import Literal
import unicodedata
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from app.schemas.block import BlockCreate, BlockState
from app.schemas.explorer_folder import ExplorerFolderCreate

MAX_BACKUP_BYTES = 64 * 1024 * 1024
MAX_BACKUP_BLOCKS = 250000


class BackupWorld(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: int = Field(ge=1, le=9007199254740991)
    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def valid_name(cls, value):
        value = value.strip()
        if not value or any(
            unicodedata.category(char).startswith("C") for char in value
        ):
            raise ValueError("Invalid world name")
        return value


class BackupBlock(BlockCreate):
    model_config = ConfigDict(extra="forbid", strict=True)
    manual_state: BlockState | None = None

    @model_validator(mode="after")
    def valid_manual_properties(self):
        if self.manual_state:
            from fastapi import HTTPException
            from app.services.block_properties import validate_properties
            from app.services.terrain import AIR

            if self.name in AIR:
                raise ValueError("Air has no editable properties")
            try:
                # An existing generic override may outlive its original key
                # after a partial inspection. Keep such archives portable.
                validate_properties(
                    self.name, self.state or {}, self.manual_state, self.manual_state
                )
            except HTTPException as error:
                raise ValueError(error.detail) from error
        return self


class WorldBackup(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    format: Literal["cc-controller-world-backup"]
    scope: Literal["account-world-dimension"]
    version: int = Field(strict=True, ge=1, le=1)
    exported_at: datetime
    world: BackupWorld
    dimension: str = Field(
        min_length=1, max_length=100, pattern=r"^[a-z0-9_.-]+:[a-z0-9_/.-]+$"
    )
    blocks: list[BackupBlock] = Field(max_length=MAX_BACKUP_BLOCKS)
    folders: list[ExplorerFolderCreate] = Field(max_length=100)

    @model_validator(mode="after")
    def unique_records(self):
        positions = {(block.x, block.y, block.z) for block in self.blocks}
        if len(positions) != len(self.blocks):
            raise ValueError("Backup contains duplicate block coordinates")
        names = {
            unicodedata.normalize("NFKC", folder.name).casefold()
            for folder in self.folders
        }
        if len(names) != len(self.folders):
            raise ValueError("Backup contains duplicate folder names")
        return self


class BackupImport(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    backup: WorldBackup
    overwrite: bool = False
    as_new: bool = False
    expected_revision: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")

    @model_validator(mode="after")
    def valid_mode(self):
        if self.overwrite and self.as_new:
            raise ValueError("Choose overwrite or a separate copy, not both")
        return self
