"""Personal explorer organization, never a turtle filesystem path."""

from sqlalchemy import Index, UniqueConstraint
from sqlmodel import Field, SQLModel


class ExplorerFolder(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint("owner_id", "world_id", "dimension", "name_key"),
    )
    id: int | None = Field(default=None, primary_key=True)
    owner_id: int = Field(foreign_key="user.id", index=True)
    org_id: int = Field(foreign_key="organisation.id", index=True)
    world_id: int = Field(foreign_key="world.id", index=True)
    dimension: str = Field(max_length=100)
    name: str = Field(max_length=100)
    name_key: str = Field(max_length=2000)


class ExplorerFolderMember(SQLModel, table=True):
    __table_args__ = (UniqueConstraint('owner_id', 'world_id', 'dimension', 'computer_id'),)
    id: int | None = Field(default=None, primary_key=True)
    owner_id: int = Field(foreign_key='user.id', index=True)
    org_id: int = Field(foreign_key='organisation.id', index=True)
    world_id: int = Field(foreign_key='world.id', index=True)
    dimension: str = Field(max_length=100)
    folder_id: int = Field(foreign_key='explorerfolder.id', index=True)
    computer_id: int = Field(foreign_key='computer.id', index=True)


class ExplorerFolderJob(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint("owner_id", "world_id", "dimension", "kind", "job_id"),
        Index("ix_explorerfolderjob_job", "kind", "job_id"),
    )
    id: int | None = Field(default=None, primary_key=True)
    owner_id: int = Field(foreign_key="user.id")
    org_id: int = Field(foreign_key="organisation.id")
    world_id: int = Field(foreign_key="world.id")
    dimension: str = Field(max_length=100)
    folder_id: int = Field(foreign_key="explorerfolder.id", index=True)
    kind: str = Field(max_length=11)
    job_id: int
