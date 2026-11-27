"""Bounded, server-timestamped diagnostic history from turtles."""
from datetime import datetime, timezone
from sqlmodel import Field, SQLModel


class TurtleLog(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    computer_id: int = Field(index=True)
    level: str = Field(max_length=10)
    message: str = Field(max_length=1024)
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
