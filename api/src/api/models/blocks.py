from sqlmodel import SQLModel, Field

class Block(SQLModel, table=True):
    x: int = Field(primary_key=True)
    y: int = Field(primary_key=True)
    z: int = Field(primary_key=True)
    name: str
    direction: str | None = None