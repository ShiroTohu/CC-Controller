import re
from pydantic import BaseModel, ConfigDict, Field, field_validator


def normalized_identity(value: str) -> str:
    value = value.strip()
    if re.fullmatch(
        r"[0-9a-fA-F]{32}|[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}", value
    ):
        return value.replace("-", "").lower()
    if re.fullmatch(r"[A-Za-z0-9_]{1,16}", value):
        return value
    raise ValueError("Enter a Java Edition Minecraft username or UUID")


class MinecraftProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity: str = Field(strict=True, min_length=1, max_length=64)

    @field_validator("identity")
    @classmethod
    def validate_identity(cls, value):
        return normalized_identity(value)


class MinecraftProfileSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    show_hat: bool = Field(strict=True)


class MinecraftProfileResponse(BaseModel):
    uuid: str | None
    username: str | None
    show_hat: bool
    has_skin: bool
    skin_version: str | None
    updated_at: float | None
