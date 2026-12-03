import pytest
from pydantic import ValidationError

from app.schemas.mining import MineBlock
from app.schemas.mining_access import (
    MAX_ACCESS_DIGS,
    MAX_CORRIDOR_CELLS,
    AccessApproval,
    AccessCorridor,
    AccessEstimate,
    MiningAccessPreview,
)
from app.services.mining_access import approve_access_corridor, matches_approved_access

STONE = "minecraft:stone"
TUFF = "minecraft:tuff"
AIR = "minecraft:cave_air"
WATER = "minecraft:water"
HOSTS = {STONE, TUFF}


def block(x, block_type=STONE, *, z=0):
    return MineBlock(x=x, y=-32, z=z, block_type=block_type)


def approve(corridor, **overrides):
    options = {
        "observed_types": {block.cell(): block.block_type for block in corridor.cells},
        "permitted_host_types": HOSTS,
        "kept_cells": set(),
        "protected_cells": set(),
    }
    return approve_access_corridor(corridor, **(options | overrides))


def test_corridor_validates_exact_connected_cells_and_budget():
    cells = (block(-2), block(-1, AIR), block(0, TUFF), block(0, z=1))
    corridor = AccessCorridor(cells=tuple(reversed(cells)), dig_budget=2)
    assert corridor.host_types_by_cell == {
        host.cell(): host.block_type for host in (cells[0], cells[2], cells[3])
    }
    with pytest.raises(ValidationError, match="orthogonally connected"):
        AccessCorridor(cells=(block(0), block(1, z=1)), dig_budget=1)
    with pytest.raises(ValidationError, match="Duplicate"):
        AccessCorridor(cells=(block(0), block(0, TUFF)), dig_budget=1)
    with pytest.raises(ValidationError, match="exceeds the number"):
        AccessCorridor(cells=(block(0), block(1, AIR)), dig_budget=2)
    with pytest.raises(ValidationError):
        AccessCorridor(cells=(block(0),), dig_budget=MAX_ACCESS_DIGS + 1)
    with pytest.raises(ValidationError):
        AccessCorridor(
            cells=tuple(block(x) for x in range(MAX_CORRIDOR_CELLS + 1)), dig_budget=1
        )


def test_approval_rejects_unknown_types_kept_cells_and_hard_protections():
    stone, air = block(0), block(1, AIR)
    corridor = AccessCorridor(cells=(stone, air), dig_budget=1)
    with pytest.raises(ValueError, match="unknown or has changed"):
        approve(corridor, observed_types={stone.cell(): STONE})
    with pytest.raises(ValueError, match="unknown or has changed"):
        approve(corridor, observed_types={stone.cell(): TUFF, air.cell(): AIR})
    for options in (
        {"kept_cells": {stone.cell()}},
        {"protected_cells": {stone.cell()}},
        {"permitted_host_types": {TUFF}},
    ):
        with pytest.raises(ValueError, match="excavation .* not permitted"):
            approve(corridor, **options)
    with pytest.raises(ValueError, match="excavation .* not permitted"):
        approve(
            AccessCorridor(cells=(block(0, WATER),), dig_budget=1),
            permitted_host_types={WATER},
        )


def test_access_replans_only_within_exact_live_types_and_remaining_budget():
    stone, air, tuff = block(-2), block(-1, AIR), block(0, TUFF)
    corridor = AccessCorridor(cells=(stone, air, tuff), dig_budget=1)
    approval = AccessApproval.model_validate_json(approve(corridor).model_dump_json())

    def may_dig(cell, live_type, **options):
        defaults = dict(
            permitted_host_types=HOSTS,
            kept_cells=set(),
            protected_cells=set(),
            charged_cells=set(),
        )
        return matches_approved_access(
            approval, cell, live_type, **(defaults | options)
        )

    assert may_dig(stone.cell(), STONE)
    assert may_dig(tuff.cell(), TUFF)
    assert not may_dig(stone.cell(), TUFF)
    assert not may_dig(air.cell(), STONE)
    assert not may_dig((1, -32, 0), STONE)
    assert not may_dig(stone.cell(), WATER, permitted_host_types={WATER})
    assert not may_dig(stone.cell(), STONE, protected_cells={stone.cell()})
    assert not may_dig(stone.cell(), STONE, kept_cells={stone.cell()})
    assert not may_dig(stone.cell(), STONE, charged_cells={stone.cell()})
    assert not may_dig(tuff.cell(), TUFF, charged_cells={stone.cell()})


def test_access_preview_can_compare_air_and_corridor_options():
    air = AccessEstimate(ore_targets=4, moves=22, host_rock_digs=0)
    with_corridor = AccessEstimate(ore_targets=5, moves=10, host_rock_digs=1)
    corridor = AccessCorridor(cells=(block(0),), dig_budget=1)
    preview = MiningAccessPreview(
        air_only=air, with_corridor=with_corridor, corridor=corridor
    )
    assert preview.air_only.moves > preview.with_corridor.moves
    assert MiningAccessPreview(air_only=air).with_corridor is None
    corridor_only = MiningAccessPreview(with_corridor=with_corridor, corridor=corridor)
    assert corridor_only.air_only is None
    with pytest.raises(ValidationError, match="Air-only estimates"):
        MiningAccessPreview(air_only=with_corridor)
    with pytest.raises(ValidationError, match="exact proposal"):
        MiningAccessPreview(with_corridor=with_corridor)
    with pytest.raises(ValidationError, match="fit the proposed access budget"):
        MiningAccessPreview(
            with_corridor=AccessEstimate(ore_targets=5, moves=10, host_rock_digs=2),
            corridor=corridor,
        )
