"""Scoped computer queries. No service method implicitly bypasses ownership."""

from fastapi import HTTPException
from sqlalchemy import delete, func
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select
from app.core.security import policy
from app.models.auth import DeviceCredential, OneTimeToken
from app.models.blocks import Block
from app.models.computers import Computer
from app.models.turtle_logs import TurtleLog
from app.models.explorer_folder import ExplorerFolderMember
from app.schemas.computer import ComputerCreate, ComputerUpdate
from app.services.access import Scope, can_manage_device


class ComputerService:
    def __init__(self, session: Session, scope: Scope):
        self.session, self.scope = session, scope

    def get_all_computers(self):
        return self.session.exec(self.scope.query(Computer).order_by(Computer.id)).all()

    def get_computer_by_id(self, computer_id: int):
        return self.session.exec(
            self.scope.query(Computer).where(Computer.id == computer_id)
        ).first()

    def get_active_computers(self):
        return self.session.exec(
            self.scope.query(Computer).where(Computer.online.is_(True))
        ).all()  # noqa: E712

    def validate_position(self, values, exclude_id=None):
        coordinates = {key: values[key] for key in ("x", "y", "z")}
        location = f"({coordinates['x']}, {coordinates['y']}, {coordinates['z']})"
        if self.session.exec(
            self.scope.query(Block, owned=True).filter_by(**coordinates)
        ).first():
            raise HTTPException(
                409, "A block already exists at coordinates " + location
            )
        query = self.scope.query(Computer, owned=True).filter_by(**coordinates)
        if exclude_id is not None:
            query = query.where(Computer.id != exclude_id)
        if self.session.exec(query).first():
            raise HTTPException(
                409, "A computer already exists at coordinates " + location
            )

    def create_computer(self, data: ComputerCreate):
        config = policy(self.session)
        owned = self.session.exec(
            select(func.count())
            .select_from(Computer)
            .where(Computer.owner_id == self.scope.user.id)
        ).one()
        total = self.session.exec(
            select(func.count())
            .select_from(Computer)
            .where(Computer.org_id == self.scope.user.org_id)
        ).one()
        if owned >= config.devices_per_user or total >= config.devices_per_org:
            raise HTTPException(409, "Device quota reached")
        self.validate_position(data.model_dump())
        row = Computer(**data.model_dump(), **self.scope.owned())
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return row

    def update_computer(self, computer_id: int, data: ComputerUpdate):
        row = self.get_computer_by_id(computer_id)
        can_manage_device(self.scope.user, row)
        values = data.model_dump(exclude_unset=True)
        if any(key in values for key in ("x", "y", "z", "direction", "type")):
            from app.services.mine_runtime import lock_mining, unfinished_mine
            from app.services.build_runtime import unfinished_build

            lock_mining(self.session, row.org_id)
            if unfinished_build(self.session, row.id):
                raise HTTPException(409, "Turtle pose is reserved for Build")
            if unfinished_mine(self.session, row.id):
                raise HTTPException(409, "Turtle pose is reserved for Mine")
        if any(key in values for key in ("x", "y", "z")):
            # Administrator edits must validate against the actual owner's scope.
            from app.services.access import get_scope
            from app.models.auth import User

            owner = self.session.get(User, row.owner_id)
            original = self.scope
            self.scope = get_scope(self.session, owner, row.world_id, row.dimension)
            try:
                self.validate_position({**row.model_dump(), **values}, row.id)
            finally:
                self.scope = original
        for key, value in values.items():
            if value is None and key in ("x", "y", "z", "label", "type"):
                raise HTTPException(422, "Required fields cannot be null")
            setattr(row, key, value)
        if "label" in values:
            row.label_locked = row.type == "turtle"
        self.session.add(row)
        try:
            self.session.commit()
        except IntegrityError:
            self.session.rollback()
            raise HTTPException(409, "Coordinates already occupied")
        self.session.refresh(row)
        return row

    def delete_computer(self, computer_id: int):
        row = self.get_computer_by_id(computer_id)
        can_manage_device(self.scope.user, row)
        from app.models.mining import MineAction, MineJob
        from app.services.mine_runtime import lock_mining, unfinished_mine
        from app.models.building import BuildAction, BuildJob
        from app.services.build_runtime import unfinished_build
        from app.services.explorer_jobs import remove_job_placements

        lock_mining(self.session, row.org_id)
        if unfinished_build(self.session, row.id):
            raise HTTPException(409, "Turtle is reserved for Build")
        if unfinished_mine(self.session, row.id):
            raise HTTPException(409, "Turtle is reserved for Mine")
        job_ids = select(MineJob.id).where(MineJob.computer_id == row.id)
        remove_job_placements(self.session, "mining", job_ids)
        self.session.exec(delete(MineAction).where(MineAction.job_id.in_(job_ids)))
        self.session.exec(delete(MineJob).where(MineJob.computer_id == row.id))
        build_ids = select(BuildJob.id).where(BuildJob.computer_id == row.id)
        remove_job_placements(self.session, "build", build_ids)
        self.session.exec(delete(BuildAction).where(BuildAction.job_id.in_(build_ids)))
        self.session.exec(delete(BuildJob).where(BuildJob.computer_id == row.id))
        from app.models.gps_host import GPSHost
        from app.models.exploration import (
            ExplorationJob,
            ExplorationScan,
            ExplorationRegion,
            ExplorationVisit,
            PathfindingAssignment,
        )
        self.session.exec(
            delete(PathfindingAssignment).where(PathfindingAssignment.computer_id == computer_id)
        )
        self.session.exec(delete(ExplorationVisit).where(ExplorationVisit.computer_id == computer_id))
        self.session.exec(delete(ExplorationRegion).where(ExplorationRegion.computer_id == computer_id))
        self.session.exec(
            delete(ExplorationScan).where(ExplorationScan.computer_id == computer_id)
        )
        self.session.exec(delete(ExplorationJob).where(ExplorationJob.computer_id == computer_id))
        self.session.exec(delete(OneTimeToken).where(OneTimeToken.computer_id == computer_id))
        self.session.exec(delete(GPSHost).where(GPSHost.computer_id == computer_id))
        self.session.exec(
            delete(DeviceCredential).where(DeviceCredential.computer_id == computer_id)
        )
        self.session.exec(delete(TurtleLog).where(TurtleLog.computer_id == computer_id))
        self.session.exec(delete(ExplorerFolderMember).where(ExplorerFolderMember.computer_id == computer_id))
        self.session.delete(row)
        self.session.commit()

    async def execute_command(self, computer_id: int, command: str):
        row = self.get_computer_by_id(computer_id)
        if row is None:
            raise HTTPException(404, "Computer not found")
        if row.owner_id != self.scope.user.id and not self.scope.org.share_control:
            raise HTTPException(403, "Turtle control is not shared")
        if not command.strip():
            raise HTTPException(400, "Command cannot be empty")
        # Never imply arbitrary Lua execution is implemented by sending a string
        # which the current structured telemetry client cannot execute.
        raise HTTPException(501, "Remote program execution is not implemented")

    def get_connection_stats(self):
        computers = self.get_all_computers()
        online = sum(bool(row.online) for row in computers)
        return {
            "total": len(computers),
            "online": online,
            "offline": len(computers) - online,
        }
