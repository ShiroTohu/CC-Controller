"""Explicit owned fixtures and authenticated device sockets (no production bypass)."""

import secrets
from sqlmodel import Session
from app.core.database import get_engine
from app.core.security import digest
from app.models.auth import DeviceCredential
from app.models.blocks import Block as BlockModel
from app.models.computers import Computer as ComputerModel


def Computer(**values):
    return ComputerModel(**{**{"org_id": 1, "owner_id": 1, "world_id": 1}, **values})


def Block(**values):
    return BlockModel(**{**{"org_id": 1, "owner_id": 1, "world_id": 1}, **values})


def device_connect(client, computer_id, *, secret=None):
    secret = secret or secrets.token_urlsafe(32)
    with Session(get_engine()) as session:
        computer = session.get(ComputerModel, computer_id)
        if computer is None:
            computer = Computer(
                id=computer_id, x=computer_id, y=63, z=0, label="Scout", type="turtle"
            )
        else:
            computer.org_id, computer.owner_id, computer.world_id = 1, 1, 1
        session.add(computer)
        credential = session.get(DeviceCredential, computer_id)
        if credential:
            credential.token_hash, credential.revoked = digest(secret), False
        else:
            credential = DeviceCredential(
                computer_id=computer_id, token_hash=digest(secret)
            )
        session.add(credential)
        session.commit()
    return client.websocket_connect(
        "/computer/ws", headers={"Authorization": "Bearer " + secret}
    )
