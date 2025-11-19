from sqlmodel import SQLModel, Field
from sqlalchemy import UniqueConstraint


class Block(SQLModel, table=True):
    """Block database model."""
    __table_args__ = (UniqueConstraint("x", "y", "z", name="uix_block_xyz"),)
    
    id: int | None = Field(default=None, primary_key=True)
    x: int = Field(index=True)
    y: int = Field(index=True)
    z: int = Field(index=True)
    name: str = Field(max_length=100, index=True)
    direction: str | None = Field(default=None, max_length=10)