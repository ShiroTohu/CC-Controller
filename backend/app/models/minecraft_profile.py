"""Account-private Minecraft appearance cache, not proof of Minecraft ownership."""

from sqlalchemy import Column, LargeBinary
from sqlmodel import Field, SQLModel


class MinecraftProfile(SQLModel, table=True):
    user_id: int = Field(primary_key=True, foreign_key="user.id")
    uuid: str | None = Field(default=None, max_length=32)
    username: str | None = Field(default=None, max_length=16)
    skin_png: bytes | None = Field(
        default=None, sa_column=Column(LargeBinary, nullable=True)
    )
    show_hat: bool = True
    updated_at: float | None = None
