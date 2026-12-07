"""Explicit, bounded permission for live ore prospecting on one exact Y."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.exploration import WorldPoint

DEFAULT_PROSPECTING_RADIUS = 8
MAX_PROSPECTING_RADIUS = 16
ProspectingOre = Annotated[str, Field(strict=True, max_length=100)]


class ProspectingPoint(WorldPoint):
    model_config = ConfigDict(extra="forbid", frozen=True)

    def cell(self) -> tuple[int, int, int]:
        return self.x, self.y, self.z


class ProspectingSettings(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    y: int = Field(strict=True, ge=-64, le=319)
    radius: int = Field(
        default=DEFAULT_PROSPECTING_RADIUS, strict=True, ge=1, le=MAX_PROSPECTING_RADIUS
    )
    ore_types: tuple[ProspectingOre, ...] = Field(min_length=1, max_length=19)


class ProspectingPolicy(ProspectingSettings):
    center: ProspectingPoint

    @model_validator(mode="after")
    def validate_world_bounds(self):
        if any(
            abs(coordinate) + self.radius > 30_000_000
            for coordinate in (self.center.x, self.center.z)
        ):
            raise ValueError("Prospecting radius crosses the world boundary")
        return self

    def contains(self, cell: tuple[int, int, int]) -> bool:
        x, y, z = cell
        return (
            y == self.y
            and abs(x - self.center.x) <= self.radius
            and abs(z - self.center.z) <= self.radius
        )

    def navigation_contains(self, cell: tuple[int, int, int]) -> bool:
        x, y, z = cell
        return (
            min(self.center.y, self.y) <= y <= max(self.center.y, self.y)
            and abs(x - self.center.x) <= self.radius
            and abs(z - self.center.z) <= self.radius
        )


class CreateProspecting(ProspectingSettings):
    computer_id: int = Field(strict=True, gt=0)
    expected_home: ProspectingPoint
    deposit_point: ProspectingPoint | None = None

    @model_validator(mode="after")
    def validate_policy(self):
        self.policy()
        return self

    def policy(self) -> ProspectingPolicy:
        return ProspectingPolicy(
            center=self.expected_home,
            y=self.y,
            radius=self.radius,
            ore_types=self.ore_types,
        )
