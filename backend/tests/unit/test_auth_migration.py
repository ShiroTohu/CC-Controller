from concurrent.futures import ThreadPoolExecutor
import pytest
from fastapi import HTTPException
from sqlalchemy import text
from sqlmodel import Session, SQLModel, create_engine, select

from app.cli import bootstrap
from app.core.database import initialize_schema
from app.core.migrations import migrate_ownership
from app.models.auth import DeviceCredential, ServerPolicy
from app.models.blocks import Block
from app.models.computers import Computer
from app.services.auth_service import new_token
from app.services.device_service import enroll


def test_legacy_migration_backup_and_adoption(tmp_path):
    database = tmp_path / "legacy.db"
    engine = create_engine(f"sqlite:///{database}")
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TABLE computer (id INTEGER PRIMARY KEY, label VARCHAR NOT NULL, type VARCHAR NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL, z INTEGER NOT NULL, direction VARCHAR, online BOOLEAN NOT NULL, last_online DATETIME NOT NULL, UNIQUE(x,y,z))"
            )
        )
        connection.execute(
            text(
                "CREATE TABLE block (id INTEGER PRIMARY KEY, x INTEGER NOT NULL, y INTEGER NOT NULL, z INTEGER NOT NULL, name VARCHAR NOT NULL, direction VARCHAR, UNIQUE(x,y,z))"
            )
        )
        connection.execute(
            text(
                "INSERT INTO computer VALUES (7,'Legacy','turtle',0,63,0,'north',0,'2025-01-01 00:00:00')"
            )
        )
        connection.execute(
            text("INSERT INTO block VALUES (8,0,62,0,'minecraft:stone',NULL)")
        )
    migrate_ownership(engine)
    SQLModel.metadata.create_all(engine)
    migrate_ownership(engine)  # Idempotent: no additional backup/rebuild.
    assert len(list(tmp_path.glob("*.pre-auth-*.bak"))) == 1
    with Session(engine) as session:
        user = bootstrap(session, "owner", "a-long-safe-password", "Recovered")
        computer = session.get(Computer, 7)
        assert computer.minecraft_id == 7
        assert (computer.org_id, computer.owner_id) == (user.org_id, user.id)
        assert session.get(Block, 8).owner_id == user.id
        with pytest.raises(ValueError):
            bootstrap(session, "intruder", "another-safe-password", "Other")


@pytest.mark.parametrize(
    ("previous", "expected"),
    [
        ((1_000_000, 5_000_000), (0, 0)),
        ((1_000_000, 80_000), (0, 80_000)),
        ((20_000, 5_000_000), (20_000, 0)),
        ((20_000, 80_000), (20_000, 80_000)),
    ],
)
def test_terrain_default_upgrade_runs_once_and_keeps_custom_limits(previous, expected):
    engine = create_engine("sqlite://")
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        session.add(
            ServerPolicy(
                blocks_per_user=previous[0],
                blocks_per_org=previous[1],
                blocks_per_minute=30_000,
                exploration_run_minutes=60,
            )
        )
        session.commit()
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "ALTER TABLE serverpolicy DROP COLUMN terrain_quota_defaults_migrated"
        )

    initialize_schema(engine)
    with Session(engine) as session:
        settings = session.get(ServerPolicy, 1)
        assert (settings.blocks_per_user, settings.blocks_per_org) == expected
        assert settings.blocks_per_minute == 30_000
        assert settings.exploration_run_minutes == 60
        settings.blocks_per_user = 1_000_000
        settings.blocks_per_org = 5_000_000
        session.commit()

    initialize_schema(engine)
    with Session(engine) as session:
        settings = session.get(ServerPolicy, 1)
        assert (settings.blocks_per_user, settings.blocks_per_org) == (1_000_000, 5_000_000)


def test_enrollment_claim_is_atomic(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'race.db'}", connect_args={"check_same_thread": False}
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = bootstrap(session, "owner", "a-long-safe-password", "Race")
        world_id = 1
        secret = new_token(session, user, "enroll", 1800, world_id=world_id)["key"]

    def attempt(_):
        with Session(engine) as session:
            try:
                enroll(
                    session, secret, 10, {"x": 0, "y": 63, "z": 0, "direction": "north"}
                )
                return True
            except HTTPException:
                session.rollback()
                return False

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(attempt, range(2))) == [False, True]
    with Session(engine) as session:
        assert len(session.exec(select(DeviceCredential)).all()) == 1
