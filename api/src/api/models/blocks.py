from fastapi import APIRouter
from sqlmodel import SQLModel, Field, Table

class Block(SQLModel, Table=True):
    id: int = Field(default=None, primary_key=True)
    x: int
    y: int
    z: int
    name: str
    direction: str | None = None