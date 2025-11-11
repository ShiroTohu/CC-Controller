from datetime import datetime
from sqlmodel import SQLModel, Field


class Computer(SQLModel, table=True):
    """Computer database model."""
    id: int = Field(default=None, primary_key=True)
    label: str = Field(default="", index=True, max_length=100)
    type: str = Field(default="computer", max_length=50)
    x: int = Field(index=True)
    y: int = Field(index=True)
    z: int = Field(index=True)
    direction: str | None = Field(default=None, max_length=10)
    online: bool = Field(default=False, index=True)
    last_online: datetime = Field(default_factory=datetime.now)