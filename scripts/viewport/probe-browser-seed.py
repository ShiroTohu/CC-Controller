"""Seed a synthetic viewport world in the isolated PostgreSQL probe database."""

import json
import os
import struct
import zlib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from sqlalchemy import insert
from sqlmodel import Session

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

fixture_kind = os.environ["PROBE_FIXTURE"]
dense = fixture_kind == "dense"
wide = fixture_kind in {"wide", "dense"}
scope_probe = os.environ.get("PROBE_MODE") == "scope"
fit_probe = os.environ.get("PROBE_MODE") == "fit"
manifest = json.loads(Path(os.environ["PROBE_MANIFEST"]).read_text())
world_name = "Dense Castle" if dense else manifest["name"] if wide else "Synthetic terrain"

with ZipFile(scratch / "pack.zip", "w", ZIP_DEFLATED) as pack:
    def write(name, data):
        pack.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)

    write("pack.mcmeta", '{"pack":{"pack_format":34,"description":"Synthetic viewport probe"}}')
    names = ["stone", "dirt"] + [f"probe_{index:03d}" for index in range(126)]
    for index, name in enumerate(names):
        image = fixture_png((17 * index + 110) % 256, (33 * index + 107) % 256, 96)
        write(f"assets/minecraft/textures/block/{name}.png", image)
    if wide:
        write("assets/minecraft/textures/block/probe_landmark.png", fixture_png(249, 12, 210))

cells = {}


def set_cell(x, y, z, name, state=None, manual_state=None):
    cells[x, y, z] = dict(name=f"minecraft:{name}", state=state, manual_state=manual_state)


cx, cy, cz = manifest["watchCenter"]
near = [
    (x, y, z)
    for x in range(cx - 2, cx + 3)
    for y in range(cy - 1, cy + 2)
    for z in range(cz - 2, cz + 3)
]
distant = [(x, 3, z) for x in range(6, 12) for z in range(-2, 2)]
for cx, cy, cz in near + distant:
    for x in range(16):
        for z in range(16):
            for dy in (0, 1):
                name = "stone" if (x // 4 + z // 4) % 2 == 0 else "dirt"
                set_cell(16 * cx + x, 16 * cy + dy, 16 * cz + z, name)

if dense:
    # Vary the per-response cell count without changing the set of indexed sections.
    for cx in range(-2, 2):
        for cz in range(-1, 1):
            for x in range(16 * cx, 16 * (cx + 1)):
                for y in range(48, 64):
                    for z in range(16 * cz, 16 * (cz + 1)):
                        if (x, y, z) not in cells:
                            set_cell(x, y, z, "stone")

if wide:
    for cx in range(-150, -138):
        for cz in range(-3, 3):
            for x in range(0, 16, 2):
                for z in range(0, 16, 2):
                    set_cell(16 * cx + x, 64, 16 * cz + z, f"probe_{(cx + cz + x + z) % 8:03d}")
                    set_cell(16 * cx + x, 65, 16 * cz + z, "air")
    for center in (manifest["latePage"], manifest["olderQueue"]):
        x, y, z = center
        for dx in range(-1, 3):
            for dz in range(-1, 3):
                set_cell(x + dx, y, z + dz, "probe_008")
    set_cell(-2422, 65, 6, "air")
    # Keep the Fit control several samples wide at the whole-dimension scale.
    # Loading and fairness retain the original marker sizes and cell totals.
    landmark_half_width = 7 if fit_probe else 3
    for x, top, z in manifest["landmarks"]:
        y = int(top)
        for dx in range(-landmark_half_width, landmark_half_width + 1):
            for dz in range(-landmark_half_width, landmark_half_width + 1):
                set_cell(x + dx, y, z + dz, "probe_landmark")
    for x in range(8, 25):
        for y in range(50, 59):
            opening = (y <= 54 and 13 <= x <= 19) or (y == 55 and 14 <= x <= 18)
            set_cell(x, y, -8, "air" if opening else "stone")
    set_cell(16, 55, -10, "lantern", {"hanging": True}, {"waterlogged": False})

create_db_and_tables()
with Session(get_engine()) as session:
    session.add(Organisation(id=1, name="Viewport probe", share_map=scope_probe))
    session.flush()
    session.add(World(id=1, org_id=1, name=world_name))
    session.add(World(id=2, org_id=1, name="Empty control"))
    password_hash = passwords.hash(os.environ["PROBE_BROWSER_PASSWORD"])
    if scope_probe:
        session.add(User(id=1, org_id=1, username="viewport-owner", role="owner", password_hash=password_hash))
        session.add(User(id=2, org_id=1, username="viewport-probe", role="member", password_hash=password_hash))
    else:
        session.add(User(id=1, org_id=1, username="viewport-probe", role="owner", password_hash=password_hash))
    session.flush()
    scope = dict(org_id=1, owner_id=1, world_id=1, dimension="minecraft:overworld")
    session.add(Computer(id=81, **scope, x=0, y=63, z=0, direction="north",
                         type="turtle", label="Fixture scout"))
    rows = [dict(scope, x=x, y=y, z=z, **block) for (x, y, z), block in cells.items()]
    for index in range(0, len(rows), 4096):
        session.execute(insert(Block), rows[index:index + 4096])
    session.commit()

section_counts = {}
for point, block in cells.items():
    section = ",".join(str(axis // 16) for axis in point)
    row = section_counts.setdefault(section, {"solid": 0, "air": 0, "styles": set()})
    if block["name"] == "minecraft:air":
        row["air"] += 1
    else:
        row["solid"] += 1
        row["styles"].add(block["name"])
for row in section_counts.values():
    row["styles"] = len(row["styles"])
near_keys = [",".join(map(str, section)) for section in near]
writers = manifest["writers"] if wide else [[x, 49, z] for x, _, z in manifest["writers"]]
assert all(tuple(point) in cells for point in writers)
for name in ("latePage", "olderQueue"):
    if wide:
        key = tuple(axis // 16 for axis in manifest[name])
        keys = sorted(tuple(map(int, section.split(","))) for section in section_counts)
        assert keys.index(key) >= 96 and key not in near, (name, key)
fixture = {
    "name": world_name,
    "wide": wide,
    "nearKeys": near_keys,
    "sections": section_counts,
    "solids": sum(row["solid"] for row in section_counts.values()),
    "knownAir": sum(row["air"] for row in section_counts.values()),
    "writers": writers,
    "landmarks": manifest["landmarks"] if wide else [],
    "sentinels": {name: manifest[name] for name in ("latePage", "olderQueue")} if wide else {},
}
(scratch / "fixture.json").write_text(json.dumps(fixture))
print(f"{world_name}: {len(section_counts)} sections, {fixture['solids']} solids, {fixture['knownAir']} known-air cells.")
