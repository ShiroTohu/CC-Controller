"""Sustained fast-tick manual traffic, not just a short burst before exhaustion."""

import importlib
import pytest
from fastapi import HTTPException
from app.core.rate_limits import rate_limits, MANUAL_FRAME_LIMIT
from app.core.security import policy
from app.services.device_service import ingestion_limit
from app.websockets.manager import computer_manager
from tests.auth_helpers import Computer


def test_two_minutes_of_manual_actions_poses_scans_and_heartbeats_fit_limits(
    session, monkeypatch
):
    clock = [0.0]
    module = importlib.import_module("app.core.rate_limits")
    monkeypatch.setattr(module, "monotonic", lambda: clock[0])
    monkeypatch.setattr(
        computer_manager.manual, "active", lambda device_id: device_id == 77
    )
    config = policy(session)
    config.blocks_per_minute = 30000
    session.add(config)
    session.commit()
    device = Computer(id=77, x=0, y=63, z=0, type="turtle")
    for step in range(1200):
        clock[0] = (step + 1) / 10
        kinds = ["position", "manual_result", "position", "block", "block"]
        if step % 5 == 0:
            kinds.append("log")
        if step % 50 == 0:
            kinds.append("heartbeat")
        for kind in kinds:
            rate_limits.consume(("device-frames", 77), MANUAL_FRAME_LIMIT, burst=100)
            ingestion_limit(session, device, kind)
    # Exiting the lease restores the existing normal-mode policy, not a bypass.
    monkeypatch.setattr(computer_manager.manual, "active", lambda _: False)
    rate_limits.buckets.clear()
    for _ in range(60):
        ingestion_limit(session, device, "position")
    with pytest.raises(HTTPException) as failure:
        ingestion_limit(session, device, "position")
    assert failure.value.status_code == 429
