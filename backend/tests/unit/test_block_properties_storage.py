"""Local-only migration and transactional stale-write tests."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from fastapi import HTTPException
from sqlalchemy import inspect, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateTable
from sqlmodel import Session, create_engine

from app.core.database import initialize_schema
from app.core.migrations import migrate_block_state, migrate_manual_block_state
from app.core.terrain_revisions import initialize_terrain_revisions
from app.models.auth import Organisation, User, World
from app.models.blocks import Block
from app.schemas.block import BlockPropertiesPatch
from app.services.access import get_scope
from app.services.block_service import BlockService


def test_sqlite_manual_migration_preserves_observations_and_is_idempotent():
    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE block (id INTEGER PRIMARY KEY, name VARCHAR, state JSON)"))
        connection.execute(text("INSERT INTO block (id, name, state) VALUES (:id, 'minecraft:oak_slab', '{\"type\":\"bottom\"}')"),
                           [{"id": number} for number in range(1, 1003)])
    migrate_block_state(engine)
    migrate_manual_block_state(engine)
    with engine.connect() as connection:
        before = connection.execute(text("SELECT id, state, manual_state, state_revision FROM block ORDER BY id")).all()
    assert len(before) == 1002
    assert all(row.state == '{"type":"bottom"}' and row.manual_state is None for row in before)
    assert len({row.state_revision for row in before}) == 1002
    assert all(len(row.state_revision) == 32 for row in before)
    migrate_manual_block_state(engine)
    with engine.connect() as connection:
        assert connection.execute(text("SELECT id, state, manual_state, state_revision FROM block ORDER BY id")).all() == before
    assert {column["name"] for column in inspect(engine).get_columns("block")} >= {"manual_state", "state_revision"}
    engine.dispose()


def test_postgres_columns_compile_as_separate_jsonb_and_opaque_revision():
    ddl = str(CreateTable(Block.__table__).compile(dialect=postgresql.dialect()))
    assert "state JSONB" in ddl and "manual_state JSONB" in ddl
    assert "state_revision VARCHAR(32) NOT NULL" in ddl


def test_concurrent_sqlite_writers_cannot_both_accept_one_revision(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'isolated.db'}", connect_args={"check_same_thread": False})
    initialize_schema(engine)
    initialize_terrain_revisions(engine)
    with Session(engine) as session:
        session.add(Organisation(id=1, name="Test"))
        session.add(World(id=1, org_id=1, name="Test"))
        session.add(User(id=1, org_id=1, username="local", password_hash="unused", role="owner"))
        row = Block(org_id=1, owner_id=1, world_id=1, x=1, y=64, z=2, name="minecraft:oak_slab")
        session.add(row)
        session.commit()
        token = row.state_revision
    barrier = Barrier(2)

    def write(value):
        with Session(engine) as session:
            scope = get_scope(session, session.get(User, 1), 1)
            barrier.wait(timeout=5)
            try:
                row = BlockService(session, scope).patch_properties(1, 64, 2, BlockPropertiesPatch(
                    expected_revision=token, properties={"type": value},
                ))
                return 200, row.state_revision
            except HTTPException as error:
                session.rollback()
                return error.status_code, None

    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(write, ("top", "double")))
        assert sorted(status for status, _ in results) == [200, 409]
        assert next(revision for status, revision in results if status == 200) != token
    finally:
        engine.dispose()
