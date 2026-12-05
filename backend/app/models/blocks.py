from sqlmodel import SQLModel, Field
from sqlalchemy import JSON, Column, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB


class Block(SQLModel, table=True):
    """Block database model."""
    __table_args__ = (UniqueConstraint("org_id", "world_id", "dimension", "owner_id", "x", "y", "z", name="uix_block_scope_xyz"),)
    
    id: int | None = Field(default=None, primary_key=True)
    org_id: int | None = Field(default=None, foreign_key="organisation.id", index=True)
    owner_id: int | None = Field(default=None, foreign_key="user.id", index=True)
    world_id: int | None = Field(default=None, foreign_key="world.id", index=True)
    dimension: str = "minecraft:overworld"
    x: int = Field(index=True)
    y: int = Field(index=True)
    z: int = Field(index=True)
    name: str = Field(max_length=100, index=True)
    direction: str | None = Field(default=None, max_length=10)
    state: dict[str, bool | int | str] | None = Field(
        default=None,
        sa_column=Column(
            JSON(none_as_null=True).with_variant(JSONB(none_as_null=True), "postgresql")
        ),
    )
