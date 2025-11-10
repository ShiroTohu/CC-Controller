from datetime import datetime
from sqlmodel import SQLModel, Field, Table

class Computer(SQLModel, Table=True):
    id: int = Field(default=None, primary_key=True)
    computerLabel: str = Field(default="")
    computerType: str = Field(default="")
    x: int
    y: int
    z: int
    direction: str | None = None
    online: bool = Field(default=False)
    lastOnline: datetime = Field(default=datetime.now())

