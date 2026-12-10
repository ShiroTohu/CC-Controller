"""Identity, tenancy and revocable credentials. Secrets are never serialized."""

from time import time
from sqlalchemy import UniqueConstraint, false
from sqlmodel import Field, SQLModel


class Organisation(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(max_length=120)
    share_map: bool = False
    share_turtles: bool = False
    share_control: bool = False


class World(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    org_id: int = Field(foreign_key="organisation.id", index=True)
    name: str = Field(max_length=120)
    server_address: str = Field(default="", max_length=253)
    tick_speed: float = Field(default=20, ge=1, le=1000)


class User(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    org_id: int = Field(foreign_key="organisation.id", index=True)
    username: str = Field(unique=True, max_length=64)
    password_hash: str | None = None
    role: str = "member"
    is_server_admin: bool = False
    enabled: bool = True


class BrowserSession(SQLModel, table=True):
    token_hash: str = Field(primary_key=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    csrf_hash: str
    expires_at: float


class OneTimeToken(SQLModel, table=True):
    token_hash: str = Field(primary_key=True)
    kind: str = Field(index=True)
    issuer_id: int = Field(foreign_key="user.id")
    org_id: int = Field(foreign_key="organisation.id")
    expires_at: float
    used_at: float | None = None
    user_id: int | None = None
    computer_id: int | None = None
    world_id: int | None = None
    dimension: str = "minecraft:overworld"
    role: str = "member"


class DeviceCredential(SQLModel, table=True):
    computer_id: int = Field(primary_key=True, foreign_key="computer.id")
    token_hash: str = Field(unique=True, index=True)
    revoked: bool = False


class OIDCIdentity(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("issuer", "subject"),)
    id: int | None = Field(default=None, primary_key=True)
    issuer: str
    subject: str
    user_id: int = Field(foreign_key="user.id", index=True)


class OIDCFlow(SQLModel, table=True):
    state_hash: str = Field(primary_key=True)
    nonce: str
    verifier: str
    expires_at: float
    invitation_hash: str | None = None
    link_user_id: int | None = None
    username: str | None = None


class ServerPolicy(SQLModel, table=True):
    id: int = Field(default=1, primary_key=True)
    registration_mode: str = "admin"
    login_mode: str = "password"
    blocks_per_minute: int = 300
    devices_per_user: int = 32
    devices_per_org: int = 256
    blocks_per_user: int = 0
    blocks_per_org: int = 0
    exploration_run_minutes: int = Field(default=0, sa_column_kwargs={"server_default": "0"})
    exploration_cube_cells: int = Field(default=0, sa_column_kwargs={"server_default": "0"})
    terrain_quota_defaults_migrated: bool = Field(
        default=True, exclude=True, sa_column_kwargs={"server_default": false()}
    )


class AuditEvent(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    org_id: int | None = Field(default=None, index=True)
    actor_id: int | None = None
    action: str
    target: str = ""
    timestamp: float = Field(default_factory=time)
