"""Seed a synthetic viewport world in the isolated PostgreSQL probe database."""

import os
import struct
import zlib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from sqlalchemy import insert
from sqlmodel import Session, select

from app.core.database import create_db_and_tables, get_engine
from app.core.security import passwords
from app.models.auth import Organisation, User, World
from app.models.blocks import Block
from app.models.computers import Computer


def fixture_png(red, green, blue):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    rows = (b"\0" + bytes((red, green, blue, 255)) * 32) * 32
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", 32, 32, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"IEND", b"")
    )


scratch = Path(os.environ["PROBE_BROWSER_SCRATCH"])
database = get_engine().url
if not scratch.name.startswith("cc-viewport-probe.") or database.query.get("host") != str(scratch):
    raise SystemExit("Refusing to seed a database outside the probe's private socket directory.")

with ZipFile(scratch / "pack.zip", "w", ZIP_DEFLATED) as pack:
    pack.writestr("pack.mcmeta", '{"pack":{"pack_format":34,"description":"Synthetic viewport probe"}}')
    names = ["stone", "dirt"] + [f"probe_{index:03d}" for index in range(126)]
    for index, name in enumerate(names):
        image = fixture_png((17 * index + 110) % 256, (33 * index + 107) % 256, 96)
        pack.writestr(f"assets/minecraft/textures/block/{name}.png", image)

create_db_and_tables()
with Session(get_engine()) as session:
    session.add(Organisation(id=1, name="Viewport probe"))
    session.flush()
    session.add(World(id=1, org_id=1, name="Synthetic terrain"))
    session.add(World(id=2, org_id=1, name="Empty control"))
    session.add(User(id=1, org_id=1, username="viewport-probe", role="owner",
                     password_hash=passwords.hash(os.environ["PROBE_BROWSER_PASSWORD"])))
    session.flush()
    scope = dict(org_id=1, owner_id=1, world_id=1, dimension="minecraft:overworld")
    session.add(Computer(id=81, **scope, x=0, y=63, z=0, direction="north",
                         type="turtle", label="Fixture scout"))
    near = [(x, y, z) for x in range(-2, 3) for y in range(2, 5) for z in range(-2, 3)]
    distant = [(x, 3, z) for x in range(6, 12) for z in range(-2, 2)]
    for cx, cy, cz in near + distant:
        session.execute(insert(Block), [
            dict(scope, x=16 * cx + x, y=16 * cy + dy, z=16 * cz + z,
                 name="minecraft:stone" if (x // 4 + z // 4) % 2 == 0 else "minecraft:dirt")
            for x in range(16) for z in range(16) for dy in (0, 1)
        ])
    # Four independent mutation targets in four nearby sections. Keep them at the
    # actual terrain surface and don't place them in a turtle's cell.
    for x, z in ((1, 1), (17, 1), (1, 17), (-15, 1)):
        assert session.exec(select(Block).where(Block.x == x, Block.y == 49, Block.z == z)).first()
    session.commit()
print("Synthetic PostgreSQL world: 75 nearby sections, 24 distant sections, 50,688 solids; empty control and 128-tile pack.")
