"""Versioned terrain reads and a paginated index of mapped sections."""

from uuid import uuid4

from sqlalchemy import and_, func, or_, tuple_
from sqlmodel import Session

from app.core.database import get_engine
from app.models.blocks import Block
from app.models.terrain import TerrainRevision
from app.services.access import Scope

AIR = {"minecraft:air", "minecraft:cave_air", "minecraft:void_air"}
INDEX_PAGE_SIZE = 96
# Revisions are counters. A controller restart can follow a restore or database
# replacement, so browsers must not match those counters across controller runs.
CACHE_EPOCH = uuid4().hex


def visibility_key(scope):
    return (
        "shared"
        if scope.org.share_map or scope.user.role in ("owner", "admin")
        else str(scope.user.id)
    )


REVISION_AXES = (TerrainRevision.cx, TerrainRevision.cy, TerrainRevision.cz)


def scoped_revisions(scope):
    return (
        scope.query(TerrainRevision, kind="map")
        .with_only_columns(*REVISION_AXES, func.sum(TerrainRevision.revision))
        .group_by(*REVISION_AXES)
    )


def chunk_versions(session, scope, keys):
    if not keys:
        return {}
    rows = session.execute(
        scoped_revisions(scope).where(tuple_(*REVISION_AXES).in_(list(keys)))
    )
    versions = {(x, y, z): int(version) for x, y, z, version in rows}
    visibility = visibility_key(scope)
    return {key: f"{visibility}:{versions.get(key, 0)}" for key in keys}


def chunk_index(session, scope, after):
    query = scoped_revisions(scope).order_by(*REVISION_AXES).limit(INDEX_PAGE_SIZE + 1)
    if after:
        query = query.where(tuple_(*REVISION_AXES) > tuple_(*after))
    rows = session.execute(query).all()
    page = rows[:INDEX_PAGE_SIZE]
    visibility = visibility_key(scope)
    return {
        "cache_epoch": CACHE_EPOCH,
        "chunks": [
            {"x": x, "y": y, "z": z, "revision": f"{visibility}:{int(revision)}"}
            for x, y, z, revision in page
        ],
        "next": ",".join(map(str, page[-1][:3])) if len(rows) > len(page) else None,
    }


def stream_versions(context, keys):
    scope = context.scope()
    if scope is None:
        return None
    with Session(get_engine()) as session:
        return chunk_versions(session, scope, keys)


def initial_anchor(scope):
    with Session(get_engine()) as session:
        row = session.execute(
            scope.query(Block, kind="map")
            .with_only_columns(Block.x, Block.y, Block.z)
            .where(Block.name.not_in(AIR))
            .order_by(Block.id)
            .limit(1)
        ).first()
    return {"x": row.x, "y": row.y, "z": row.z} if row else None


def chunk_bounds(key):
    return and_(
        *(
            axis.between(value * 16, value * 16 + 15)
            for axis, value in zip((Block.x, Block.y, Block.z), key)
        )
    )


def read_chunks(session: Session, scope: Scope, requests):
    wanted = {row.key(): row.revision for row in requests}
    versions = chunk_versions(session, scope, wanted)
    # Read versions before content so a concurrent commit cannot mark old
    # geometry as current. A newer commit will be advertised by the next watch.
    changed = {key: {} for key, revision in versions.items() if revision != wanted[key]}
    if changed:
        query = (
            scope.query(Block, kind="map")
            .where(or_(*(chunk_bounds(key) for key in changed)))
            .order_by(Block.id)
        )
        for row in session.exec(query):
            point = row.x, row.y, row.z
            key = tuple(axis // 16 for axis in point)
            # Match ordinary snapshot semantics: the newest visible observation wins.
            changed[key][point] = row
    return [
        {
            "x": x,
            "y": y,
            "z": z,
            "revision": versions[x, y, z],
            "blocks": [
                {
                    "x": row.x,
                    "y": row.y,
                    "z": row.z,
                    "name": row.name,
                    "direction": row.direction,
                    **({"state": row.state} if row.state is not None else {}),
                    **({"manual_state": row.manual_state} if row.manual_state is not None else {}),
                }
                for row in cells.values()
                if row.name not in AIR
            ],
            **(
                {"air": [
                    (row.x & 15) | ((row.y & 15) << 4) | ((row.z & 15) << 8)
                    for row in cells.values() if row.name in AIR
                ]}
                if any(row.name in AIR for row in cells.values()) else {}
            ),
        }
        for (x, y, z), cells in changed.items()
    ]
