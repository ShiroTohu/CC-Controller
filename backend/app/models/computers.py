from datetime import datetime
from sqlmodel import SQLModel, Field
from sqlalchemy import Column, JSON, UniqueConstraint, false


class Computer(SQLModel, table=True):
    """Computer database model."""

    __table_args__ = (
        UniqueConstraint(
            "org_id",
            "world_id",
            "dimension",
            "owner_id",
            "x",
            "y",
            "z",
            name="uix_computer_scope_xyz",
        ),
    )

    id: int = Field(default=None, primary_key=True)
    org_id: int | None = Field(default=None, foreign_key="organisation.id", index=True)
    owner_id: int | None = Field(default=None, foreign_key="user.id", index=True)
    world_id: int | None = Field(default=None, foreign_key="world.id", index=True)
    dimension: str = "minecraft:overworld"
    minecraft_id: int | None = None
    label: str = Field(default="", index=True, max_length=100)
    label_locked: bool = Field(default=False, sa_column_kwargs={"server_default": false()})
    type: str = Field(default="computer", max_length=50)
    x: int = Field(index=True)
    y: int = Field(index=True)
    z: int = Field(index=True)
    direction: str | None = Field(default=None, max_length=10)
    fuel: int | str | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    online: bool = Field(default=False, index=True)
    last_online: datetime = Field(default_factory=datetime.now)
