from sqlmodel import SQLModel, Field
from sqlalchemy import JSON, Column, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from uuid import uuid4


def new_state_revision():
    # Not a content hash: returning to an earlier value must not permit ABA edits.
    return uuid4().hex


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
    manual_state: dict[str, bool | int | str] | None = Field(
        default=None,
        sa_column=Column(
            JSON(none_as_null=True).with_variant(JSONB(none_as_null=True), "postgresql")
        ),
    )
    state_revision: str = Field(
        default_factory=new_state_revision,
        sa_column=Column(
            String(32), nullable=False, default=new_state_revision,
            onupdate=new_state_revision,
        ),
    )
