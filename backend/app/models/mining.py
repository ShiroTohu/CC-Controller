"""Records for Mine reservations, progress, and checked action outcomes."""

from enum import StrEnum
from uuid import uuid4

from sqlalchemy import CheckConstraint, Index, Text, false
from sqlmodel import Field, SQLModel


class MineJobStatus(StrEnum):
    PAUSED = "paused"
    RUNNING = "running"
    SERVICING = "servicing"
    CANCELLING = "cancelling"
    CANCELLED = "cancelled"
    COMPLETED = "completed"


class MineActionStatus(StrEnum):
    PENDING = "pending"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    UNCERTAIN = "uncertain"


class MineJob(SQLModel, table=True):
    __table_args__ = (
        Index("ix_mine_job_scope", "org_id", "world_id", "dimension"),
        CheckConstraint("kind IN ('mine', 'quarry')", name="ck_mine_job_kind"),
    )

    id: int | None = Field(default=None, primary_key=True)
    protocol_id: str = Field(
        default_factory=lambda: uuid4().hex, max_length=32, unique=True
    )
    computer_id: int = Field(foreign_key="computer.id", index=True)
    owner_id: int = Field(foreign_key="user.id")
    confirmed_by_id: int = Field(foreign_key="user.id")
    org_id: int = Field(foreign_key="organisation.id")
    world_id: int = Field(foreign_key="world.id")
    dimension: str = Field(max_length=100)
    kind: str = Field(
        default="mine", max_length=6, sa_column_kwargs={"server_default": "mine"}
    )
    name: str | None = Field(default=None, max_length=120)
    home_x: int
    home_y: int
    home_z: int
    plan_json: str = Field(sa_type=Text)
    access_json: str | None = Field(default=None, sa_type=Text)
    progress_json: str = Field(default="{}", sa_type=Text)
    runtime_json: str = Field(default="{}", sa_type=Text)
    target_total: int = 0
    mined: int = 0
    skipped: int = 0
    status: MineJobStatus = MineJobStatus.PAUSED
    reason: str = Field(default="Not started", max_length=256)
    # Finished jobs can be deleted from the browser while their action receipts
    # remain available to acknowledge a turtle's last result after reconnect.
    deleted: bool = Field(default=False, sa_column_kwargs={"server_default": false()})


class MineAction(SQLModel, table=True):
    """A checked request and its outcome, identified by job and sequence."""

    job_id: int = Field(primary_key=True, foreign_key="minejob.id", ondelete="CASCADE")
    sequence: int = Field(primary_key=True)
    armed: bool = Field(default=False, sa_column_kwargs={"server_default": false()})
    request_json: str = Field(sa_type=Text)
    status: MineActionStatus = MineActionStatus.PENDING
    result_json: str | None = Field(default=None, sa_type=Text)
