from pydantic import BaseModel, Field


class RoutePoint(BaseModel):
    x: int = Field(strict=True, ge=-30000000, le=30000000)
    y: int = Field(strict=True, ge=-64, le=319)
    z: int = Field(strict=True, ge=-30000000, le=30000000)


class RouteRequest(BaseModel):
    waypoints: list[RoutePoint] = Field(min_length=1, max_length=64)
    blocked: list[RoutePoint] = Field(default_factory=list, max_length=128)
