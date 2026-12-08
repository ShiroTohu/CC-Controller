"""Durable planning state. No growing world map is kept on a turtle."""

from sqlalchemy import Index, Text, false, true
from sqlmodel import Field, SQLModel


class ExplorationRegion(SQLModel, table=True):
    """Pre-workflow turtle-scoped regions, retained for database upgrades."""

    computer_id: int = Field(
        primary_key=True, foreign_key="computer.id", ondelete="CASCADE"
    )
    org_id: int
    owner_id: int
    world_id: int
    dimension: str
    region_json: str


class PathfindingJob(SQLModel, table=True):
    """Shared geometry independent of any computer or exploration run."""

    __table_args__ = (
        Index("ix_pathfinding_scope", "org_id", "world_id", "dimension"),
        {"sqlite_autoincrement": True},
    )

    id: int | None = Field(default=None, primary_key=True)
    org_id: int = Field(foreign_key="organisation.id")
    owner_id: int = Field(foreign_key="user.id")
    world_id: int = Field(foreign_key="world.id")
    dimension: str = Field(max_length=100)
    name: str = Field(max_length=100)
    region_json: str | None = Field(default=None, sa_type=Text)
    survey_mode: str = Field(
        default="terrain", max_length=7, sa_column_kwargs={"server_default": "exact"}
    )
    use_geo_scanner: bool = Field(default=True, sa_column_kwargs={"server_default": true()})
    completed: bool = Field(default=False, sa_column_kwargs={"server_default": false()})
    legacy: bool = False


class PathfindingAssignment(SQLModel, table=True):
    """A turtle may be assigned to one Pathfinding job at a time."""

    computer_id: int = Field(
        primary_key=True, foreign_key="computer.id", ondelete="CASCADE"
    )
    job_id: int = Field(foreign_key="pathfindingjob.id", ondelete="CASCADE", index=True)


class ExplorationJob(SQLModel, table=True):
    computer_id: int = Field(primary_key=True, foreign_key="computer.id")
    org_id: int
    owner_id: int
    world_id: int
    dimension: str
    pathfinding_job_id: int | None = Field(
        default=None, foreign_key="pathfindingjob.id", ondelete="SET NULL", index=True
    )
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
    survey_exhausted: bool = Field(default=False, sa_column_kwargs={"server_default": false()})
    started_at: float | None = None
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


class ExplorationScan(SQLModel, table=True):
    """Compact coverage for the current run; scoped by its authenticated job."""

    computer_id: int = Field(
        primary_key=True, foreign_key="computer.id", ondelete="CASCADE"
    )
    sequence: int = Field(primary_key=True)
    x: int
    y: int
    z: int
    radius: int
    # An incomplete sweep can upload block IDs, but cannot establish air.
    occupied: bytes
    # None for legacy/unbounded sweeps. A scoped mask marks cells inside the
    # applied region at acknowledgement, even if those bounds are edited later.
    coverage: bytes | None = None

    def covers(self, point, margin=0):
        if not self.occupied:
            return False
        if self.coverage is not None:
            # Scoped coverage can have holes. It does not imply a full survey
            # of a cell and its neighbors.
            return margin == 0 and self.includes(point)
        return self._in_radius(point, margin)

    def includes(self, point):
        return self._in_radius(point) and (
            self.coverage is None or self._has_bit(self.coverage, point)
        )

    def _in_radius(self, point, margin=0):
        x, y, z = point
        return (
            max(abs(x - self.x), abs(y - self.y), abs(z - self.z)) + margin
            <= self.radius
        )

    def blocks(self, point):
        return self._has_bit(self.occupied, point)

    def _has_bit(self, mask, point):
        x, y, z = point
        side = self.radius * 2 + 1
        offset = (
            ((x - self.x + self.radius) * side + (y - self.y + self.radius)) * side
            + z
            - self.z
            + self.radius
        )
        return bool(mask[offset // 8] & (1 << (offset % 8)))
