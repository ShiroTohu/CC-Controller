"""API v1 router configuration."""

from fastapi import APIRouter

from app.api.v1.endpoints import (
    auth,
    building,
    blocks,
    computers,
    devices,
    exploration,
    explorer_folders,
    minecraft_profile,
    mining,
    mining_scan,
    world_backups,
    oidc,
)

api_router = APIRouter()

# Include all v1 endpoints
api_router.include_router(blocks.router)
api_router.include_router(computers.router)
api_router.include_router(auth.router)
api_router.include_router(devices.router)
api_router.include_router(oidc.router)
api_router.include_router(exploration.router)
api_router.include_router(mining.router)
api_router.include_router(building.router)
api_router.include_router(mining_scan.router)
api_router.include_router(explorer_folders.router)
api_router.include_router(minecraft_profile.router)
api_router.include_router(world_backups.router)
