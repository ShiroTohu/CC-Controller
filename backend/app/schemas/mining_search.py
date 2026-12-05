"""Ore Search selection, paged candidates, and the observed vein snapshot."""

from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.schemas.mining import MAX_EXPLICIT_TARGETS, BlockType, MineBlock, MinePoint
from app.schemas.mining_quarry import MiningVolume

MAX_SEARCH_PAGE_SIZE = 256
SearchRevision = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
SearchStatus = Literal["not_surveyed", "no_ore_observed", "ore_observed"]


class SearchSelection(MiningVolume):
    ore_types: tuple[BlockType, ...] = Field(
        min_length=1, max_length=MAX_EXPLICIT_TARGETS
    )


@dataclass(frozen=True)
class SearchCandidatePage:
    candidates: tuple[MineBlock, ...]
    next_after: MinePoint | None


@dataclass(frozen=True)
class SearchVein:
    block_type: str
    blocks: tuple[MineBlock, ...]

    @property
    def anchor(self) -> MinePoint:
        """First coordinate in X/Y/Z order, unique within this survey."""
        first = self.blocks[0]
        return MinePoint(x=first.x, y=first.y, z=first.z)


@dataclass(frozen=True)
class SearchSurvey:
    volume: int
    observed_cells: int
    veins: tuple[SearchVein, ...]
    source: Literal["map_observations"] = "map_observations"

    @property
    def unobserved_cells(self) -> int:
        return self.volume - self.observed_cells

    @property
    def status(self) -> SearchStatus:
        if self.veins:
            return "ore_observed"
        if self.observed_cells:
            return "no_ore_observed"
        return "not_surveyed"


class SearchVeinFragment(BaseModel):
    vein_anchor: MinePoint
    index: int
    count: int


class SearchPageVein(BaseModel):
    anchor: MinePoint
    block_type: BlockType
    blocks: tuple[MineBlock, ...]
    fragment: SearchVeinFragment | None = Field(
        default=None, exclude_if=lambda value: value is None
    )


class SearchPage(BaseModel):
    volume: int
    observed_cells: int
    unobserved_cells: int
    source: Literal["map_observations"] = "map_observations"
    revision: SearchRevision
    status: SearchStatus
    veins: list[SearchPageVein] = Field(default_factory=list)
    next_page: int | None = None
