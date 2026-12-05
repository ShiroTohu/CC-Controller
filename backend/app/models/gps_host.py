from sqlmodel import SQLModel, Field


class GPSHost(SQLModel, table=True):
    computer_id: int = Field(
        primary_key=True, foreign_key="computer.id", ondelete="CASCADE"
    )
    center_x: int
    center_y: int
    center_z: int
    role: str
    rotation: int = 0
    setup_id: str | None = None
    revision: int = 0


class GPSSetup(SQLModel, table=True):
    id: str = Field(primary_key=True)
    owner_id: int = Field(foreign_key="user.id", index=True)
    org_id: int = Field(foreign_key="organisation.id")
    world_id: int = Field(foreign_key="world.id")
    dimension: str
    rotation: int = 0
    revision: int = 0
    center_x: int | None = None
    center_y: int | None = None
    center_z: int | None = None
    expires_at: float


class GPSSetupKey(SQLModel, table=True):
    token_hash: str = Field(
        primary_key=True, foreign_key="onetimetoken.token_hash", ondelete="CASCADE"
    )
    setup_id: str = Field(foreign_key="gpssetup.id")
    role: str
