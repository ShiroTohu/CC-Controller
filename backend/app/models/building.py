"""Durable, scoped build plans and at-most-once checked actions."""
from uuid import uuid4

from sqlalchemy import Index, Text, false
from sqlmodel import Field, SQLModel


class BuildJob(SQLModel, table=True):
    __table_args__ = (Index("ix_build_scope", "org_id", "world_id", "dimension"),)
    id: int | None = Field(default=None, primary_key=True)
    protocol_id: str = Field(default_factory=lambda: uuid4().hex, max_length=32, unique=True)
    computer_id: int = Field(foreign_key="computer.id", index=True)
    owner_id: int = Field(foreign_key="user.id")
    confirmed_by_id: int = Field(foreign_key="user.id")
    org_id: int = Field(foreign_key="organisation.id")
    world_id: int = Field(foreign_key="world.id")
    dimension: str = Field(max_length=100)
    name: str | None = Field(default=None, max_length=120)
    plan_json: str = Field(sa_type=Text)
    runtime_json: str = Field(sa_type=Text)
    status: str = Field(default="running", max_length=20)
    reason: str = Field(default="Confirmed", max_length=256)
    placed: int = 0
    total: int = 0
    # Retain receipts and request identity after the browser deletes a finished job.
    deleted: bool = Field(default=False, sa_column_kwargs={"server_default": false()})


class BuildAction(SQLModel, table=True):
    job_id: int = Field(primary_key=True, foreign_key="buildjob.id", ondelete="CASCADE")
    sequence: int = Field(primary_key=True)
    armed: bool = False
    request_json: str = Field(sa_type=Text)
    status: str = Field(default="pending", max_length=20)
    result_json: str | None = Field(default=None, sa_type=Text)
