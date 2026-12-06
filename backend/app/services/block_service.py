"""Per-user observations with independently configurable organisation visibility."""

from fastapi import HTTPException
from sqlmodel import Session
from app.core.rate_limits import block_upload_burst, rate_limits
from app.core.security import policy
from app.models.blocks import Block
from app.models.computers import Computer
from app.schemas.block import BlockCreate, BlockUpdate
from app.services.access import Scope
from app.services.device_service import check_block_quota, lock_terrain_writes
from app.services.block_properties import remaining_manual, validate_properties
from app.services.terrain import AIR


class BlockService:
    def __init__(self, session: Session, scope: Scope):
        self.session, self.scope = session, scope

    def get_all_blocks(self):
        rows = self.session.exec(
            self.scope.query(Block, kind="map").order_by(Block.id)
        ).all()
        # Latest-created observation wins duplicate shared coordinates. Private
        # observations remain separate in storage when sharing is switched off.
        return list({(row.x, row.y, row.z): row for row in rows}.values())

    def get_block_by_position(self, x, y, z, *, owned=False):
        return self.session.exec(
            self.scope.query(Block, kind="map", owned=owned)
            .where(Block.x == x, Block.y == y, Block.z == z)
            .order_by(Block.id.desc())
            .execution_options(populate_existing=True)
        ).first()

    def response(self, row, *, details=False):
        data = {
            key: getattr(row, key)
            for key in ("x", "y", "z", "name", "direction", "state")
        }
        if row.manual_state is not None:
            data["manual_state"] = row.manual_state
        if details:
            data.update(
                state_revision=row.state_revision,
                editable=row.owner_id == self.scope.user.id and row.name not in AIR,
            )
        return data

    def patch_properties(self, x, y, z, data):
        lock_terrain_writes(self.session, self.scope.user.org_id)
        # Select the displayed winner, not an older owned row hidden behind it.
        row = self.get_block_by_position(x, y, z)
        if row is None:
            raise HTTPException(404, "Block not found")
        if row.owner_id != self.scope.user.id:
            raise HTTPException(403, "Shared block observations are read-only")
        if row.state_revision != data.expected_revision:
            raise HTTPException(409, "Block changed; reload its details before editing")
        if row.name in AIR:
            raise HTTPException(422, "Air has no editable properties")
        manual = dict(row.manual_state or {})
        validate_properties(row.name, row.state or {}, manual, data.properties)
        for key, value in data.properties.items():
            if value is None:
                manual.pop(key, None)
            else:
                if row.name.endswith("_button") and key in ("powered", "pressed"):
                    manual.pop("pressed" if key == "powered" else "powered", None)
                manual[key] = value
        if len(manual) > 64:
            raise HTTPException(422, "Too many manual properties")
        row.manual_state = manual or None
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return row

    def create_block(self, data: BlockCreate):
        config = policy(self.session)
        lock_terrain_writes(self.session, self.scope.user.org_id)
        rate_limits.consume(
            ("blocks-user", self.scope.user.id),
            config.blocks_per_minute * 5,
            burst=block_upload_burst(config.blocks_per_minute * 5, 30),
        )
        rate_limits.consume(
            ("blocks-org", self.scope.user.org_id),
            config.blocks_per_minute * 20,
            burst=block_upload_burst(config.blocks_per_minute * 20, 60),
        )
        coordinates = {key: getattr(data, key) for key in ("x", "y", "z")}
        if self.session.exec(
            self.scope.query(Computer, owned=True).filter_by(**coordinates)
        ).first():
            raise HTTPException(
                409,
                f"A computer already exists at coordinates ({data.x}, {data.y}, {data.z})",
            )
        if self.get_block_by_position(**coordinates, owned=True):
            raise HTTPException(409, "Block already exists at these coordinates")
        check_block_quota(self.session, self.scope.user.id, self.scope.user.org_id)
        row = Block(**data.model_dump(), **self.scope.owned())
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return row

    def update_block(self, x, y, z, data: BlockUpdate):
        lock_terrain_writes(self.session, self.scope.user.org_id)
        row = self.get_block_by_position(x, y, z, owned=True)
        if row is None:
            raise HTTPException(404, "Block not found")
        changes = data.model_dump(exclude_unset=True)
        replaced = changes.get("name", row.name) != row.name
        if replaced:
            changes.setdefault("state", None)
        row.manual_state = remaining_manual(
            row.manual_state, name=row.name, replaced=replaced, observed=changes.get("state")
        )
        for key, value in changes.items():
            if key == "name" and value is None:
                raise HTTPException(422, "Name cannot be null")
            setattr(row, key, value)
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return row

    def delete_block(self, x, y, z):
        lock_terrain_writes(self.session, self.scope.user.org_id)
        row = self.get_block_by_position(x, y, z, owned=True)
        if row is None:
            raise HTTPException(404, "Block not found")
        self.session.delete(row)
        self.session.commit()

    def get_blocks_in_area(self, x1, y1, z1, x2, y2, z2):
        return [
            row
            for row in self.get_all_blocks()
            if min(x1, x2) <= row.x <= max(x1, x2)
            and min(y1, y2) <= row.y <= max(y1, y2)
            and min(z1, z2) <= row.z <= max(z1, z2)
        ]
