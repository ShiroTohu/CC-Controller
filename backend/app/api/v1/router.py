"""API v1 router configuration."""
from fastapi import APIRouter

from app.api.v1.endpoints import blocks, computers

api_router = APIRouter()

# Include all v1 endpoints
api_router.include_router(blocks.router)
api_router.include_router(computers.router)

