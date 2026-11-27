"""Empty-space observations use the existing scoped block ingestion protocol."""
from sqlmodel import select

from app.models.blocks import Block
from app.models.computers import Computer
from app.websockets.computer import save_block


def test_air_replaces_only_the_devices_owned_observation(client, session):
    computer = Computer(org_id=1, owner_id=1, world_id=1, x=0, y=64, z=0)
    other_scope = Block(org_id=1, owner_id=1, world_id=1, dimension="minecraft:the_nether",
                        x=10, y=64, z=0, name="minecraft:netherrack")
    session.add(other_scope)
    session.commit()
    stone = {"x": 10, "y": 64, "z": 0, "name": "minecraft:stone"}
    saved = save_block(stone, computer)
    air = save_block({**stone, "name": "minecraft:air"}, computer)
    assert air["id"] == saved["id"]
    rows = session.exec(select(Block).where(Block.x == 10, Block.dimension == "minecraft:overworld")).all()
    assert len(rows) == 1
    assert rows[0].name == "minecraft:air"
    assert rows[0].owner_id == 1 and rows[0].world_id == 1
    session.refresh(other_scope)
    assert other_scope.name == "minecraft:netherrack"
    # Air remains durable so a reconnect does not resurrect an old solid block.
    assert client.get("/api/v1/blocks/").json()[0]["name"] == "minecraft:air"
