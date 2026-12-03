from sqlalchemy import Column, ForeignKey, MetaData, String, Table, event, select
from sqlmodel import create_engine

from app.core.sqlite_to_postgres import copy_tables


def test_copy_omits_expired_token_links_and_preserves_live_enrollment(tmp_path):
    schema = MetaData()
    tokens = Table("token", schema, Column("token_hash", String, primary_key=True))
    setups = Table("setup", schema, Column("id", String, primary_key=True))
    keys = Table(
        "setup_key",
        schema,
        Column(
            "token_hash",
            String,
            ForeignKey(tokens.c.token_hash, ondelete="CASCADE"),
            primary_key=True,
        ),
        Column("setup_id", String, ForeignKey(setups.c.id), nullable=False),
    )
    # Legacy SQLite allowed deletion of a token without applying the cascade.
    source = create_engine(f"sqlite:///{tmp_path / 'snapshot.db'}")
    schema.create_all(source)
    with source.begin() as connection:
        connection.execute(tokens.insert(), {"token_hash": "current"})
        connection.execute(setups.insert(), {"id": "gps-layout"})
        connection.execute(
            keys.insert(),
            [
                {"token_hash": "expired", "setup_id": "gps-layout"},
                {"token_hash": "current", "setup_id": "gps-layout"},
            ],
        )

    target = create_engine("sqlite://")

    @event.listens_for(target, "connect")
    def enforce_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    schema.create_all(target)
    with target.begin() as destination:
        assert copy_tables(source, destination, schema.sorted_tables) == 3
        assert destination.execute(select(keys)).all() == [("current", "gps-layout")]
        assert destination.execute(select(setups.c.id)).scalar_one() == "gps-layout"
