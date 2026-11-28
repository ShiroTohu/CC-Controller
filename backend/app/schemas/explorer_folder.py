import unicodedata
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
