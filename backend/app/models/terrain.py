"""Revisions are scoped to an owner; shared views aggregate visible revisions."""

from sqlalchemy import BigInteger
from sqlmodel import Field, SQLModel


class TerrainRevision(SQLModel, table=True):
    __tablename__ = "terrain_revision"

    org_id: int = Field(primary_key=True)
    world_id: int = Field(primary_key=True)
    dimension: str = Field(primary_key=True, max_length=100)
    cx: int = Field(primary_key=True)
    cy: int = Field(primary_key=True)
    cz: int = Field(primary_key=True)
    owner_id: int = Field(primary_key=True)
    revision: int = Field(sa_type=BigInteger)
