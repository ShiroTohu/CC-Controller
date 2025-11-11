from sqlmodel import SQLModel, Field


class Block(SQLModel, table=True):
    """Block database model."""
    x: int = Field(primary_key=True)
    y: int = Field(primary_key=True)
    z: int = Field(primary_key=True)
    name: str = Field(max_length=100, index=True)
    direction: str | None = Field(default=None, max_length=10)