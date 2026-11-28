import unicodedata
from typing import Annotated
from pydantic import BaseModel, ConfigDict, Field, field_validator


class ExplorerFolderCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(strict=True, min_length=1, max_length=100)

    @field_validator("name", mode="before")
    @classmethod
    def clean_name(cls, value):
        if isinstance(value, str):
            value = value.strip()
            if any(unicodedata.category(char).startswith("C") for char in value):
                raise ValueError("Folder names cannot contain control characters")
        return value


class ExplorerFolderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    computer_ids: list[int] = Field(default_factory=list)


class ExplorerMove(BaseModel):
    model_config = ConfigDict(extra='forbid')
    computer_ids: list[Annotated[int, Field(strict=True, gt=0)]] = Field(min_length=1, max_length=250)
    folder_id: Annotated[int, Field(strict=True, gt=0)] | None = None

    @field_validator('computer_ids')
    @classmethod
    def unique_ids(cls, value):
        if len(value) != len(set(value)):
            raise ValueError('Select each device only once')
        return value
