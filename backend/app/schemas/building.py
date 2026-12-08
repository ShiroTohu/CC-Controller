"""Builds deliberately accept only inert single-cell blocks, never usable items."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.job_name import JobName
from app.schemas.mining import MineBlock, MineInstruction, MinePoint, MineTick
from app.schemas.telemetry import InventoryItem, InventorySlot

# Do not accept buckets, seeds, doors, falling blocks, or arbitrary mod items:
# turtle.place() on those can affect cells outside the confirmed plan.
BUILD_TYPES = frozenset(
    "minecraft:" + name for name in (
        "stone", "cobblestone", "deepslate", "cobbled_deepslate", "granite",
        "diorite", "andesite", "tuff", "calcite", "dirt", "coarse_dirt",
        "bricks", "stone_bricks", "mossy_stone_bricks", "cracked_stone_bricks",
        "glass", "obsidian", "netherrack", "blackstone", "basalt", "end_stone",
        "sandstone", "red_sandstone", "smooth_stone", "quartz_block",
        *(wood + "_planks" for wood in (
            "oak", "spruce", "birch", "jungle", "acacia", "dark_oak",
            "mangrove", "cherry", "bamboo", "crimson", "warped",
        )),
        *(color + "_" + material for color in (
            "white", "orange", "magenta", "light_blue", "yellow", "lime", "pink",
            "gray", "light_gray", "cyan", "purple", "blue", "brown", "green",
            "red", "black",
        ) for material in ("wool", "concrete", "terracotta", "stained_glass")),
    )
)


class BuildPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    blocks: tuple[MineBlock, ...] = Field(min_length=1, max_length=256)

    @model_validator(mode="after")
    def checked(self):
        if len({block.cell() for block in self.blocks}) != len(self.blocks):
            raise ValueError("Duplicate build positions")
        if any(block.block_type not in BUILD_TYPES for block in self.blocks):
            raise ValueError("Only supported inert single-cell building blocks are allowed")
        return self


class CreateBuild(BuildPlan):
    computer_id: int = Field(strict=True, gt=0)
    name: JobName | None = None
    expected_home: MinePoint
    # A retry after a lost HTTP response must not create another job.
    request_id: str = Field(pattern=r"^[0-9a-f]{32}$")


class BuildTick(MineTick):
    build_protocol: Literal[1]
    inventory: dict[InventorySlot, InventoryItem]


class BuildInstruction(MineInstruction):
    kind: Literal["turn_left", "turn_right", "inspect", "move", "place"]
