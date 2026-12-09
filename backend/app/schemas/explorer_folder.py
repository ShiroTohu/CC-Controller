import unicodedata
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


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


class ExplorerJobRef(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    kind: Literal["mining", "build", "pathfinding"]
    id: int = Field(strict=True, gt=0, le=2**63 - 1)


class ExplorerFolderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    computer_ids: list[int] = Field(default_factory=list)
    jobs: list[ExplorerJobRef] = Field(default_factory=list)


class ExplorerMove(BaseModel):
    model_config = ConfigDict(extra="forbid")
    computer_ids: list[Annotated[int, Field(strict=True, gt=0)]] = Field(
        default_factory=list, max_length=250
    )
    jobs: list[ExplorerJobRef] = Field(default_factory=list, max_length=250)
    folder_id: Annotated[int, Field(strict=True, gt=0)] | None = None

    @model_validator(mode="after")
    def validate_selection(self):
        if not 1 <= len(self.computer_ids) + len(self.jobs) <= 250:
            raise ValueError("Select between 1 and 250 devices and jobs")
        if len(self.computer_ids) != len(set(self.computer_ids)) or len(self.jobs) != len(set(self.jobs)):
            raise ValueError("Select each device or job only once")
        return self
