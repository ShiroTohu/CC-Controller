"""Durable planning state. No growing world map is kept on a turtle."""

from sqlalchemy import Index
from sqlmodel import Field, SQLModel


class ExplorationJob(SQLModel, table=True):
    computer_id: int = Field(primary_key=True, foreign_key="computer.id")
    org_id: int
    owner_id: int
    world_id: int
    dimension: str
    home_x: int
    home_y: int
    home_z: int
    run: str = ""
    sequence: int = 0
    response_json: str = "{}"
    pose_json: str = "{}"
    status: str = "paused"
    reason: str = "Not started"
    return_mode: bool = False
    legacy_imported: bool = False
    steps: int = 0
    visits: int = 0
    avoided_json: str = "{}"


class ExplorationVisit(SQLModel, table=True):
    __table_args__ = (
        Index(
            "ix_exploration_visit_scope",
            "org_id",
            "world_id",
            "dimension",
            "x",
            "y",
            "z",
        ),
    )
    computer_id: int = Field(primary_key=True, foreign_key="computer.id")
    x: int = Field(primary_key=True)
    y: int = Field(primary_key=True)
    z: int = Field(primary_key=True)
    org_id: int
    owner_id: int
    world_id: int
    dimension: str
    scanned: bool = False
