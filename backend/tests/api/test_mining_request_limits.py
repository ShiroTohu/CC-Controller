from json import dumps

import pytest

from app.core.http_security import MINING_SELECTION_BODY_LIMIT
from app.schemas.mining_access import CreateMineWithAccess

MINING = "/api/v1/mining"
SCOPE = "?world_id=1&dimension=minecraft:overworld"
ORE = "minecraft:iron_ore"
HOME = {"x": -30_000_000, "y": -64, "z": -30_000_000}


@pytest.mark.parametrize(
    ("route", "variant"),
    [
        ("/search", "search"),
        ("/search/scan", "scan"),
        ("/quarry/entry", "quarry"),
        ("/quarry/jobs", "quarry"),
        ("/access-preview", "mine"),
        ("/jobs", "mine"),
    ],
)
def test_selection_routes_accept_large_valid_bodies_and_reject_oversize(
    client, route, variant
):
    runs = [
        {"y": -64, "z": -30_000_000 + i, "min_x": -30_000_000, "max_x": -29_999_985}
        for i in range(512)
    ]
    assignment = {"computer_id": 12345, "expected_home": HOME}
    search = {"runs": runs, "ore_types": [ORE]}
    payloads = {
        "search": search,
        "scan": {"computer_id": 12345, "selection": search},
        "quarry": assignment | {"plan": {"runs": runs}},
        "mine": assignment | {"selection": {"run_shapes": [{"runs": runs}]}},
    }
    body = dumps(payloads[variant], separators=(",", ":")).encode()
    assert 16_384 < len(body) < MINING_SELECTION_BODY_LIMIT
    path = MINING + route + SCOPE
    headers = {"Content-Type": "application/json"}
    response = client.post(path, content=body, headers=headers)
    if variant == "search":
        assert response.status_code == 200, response.text
        assert response.json()["volume"] == 8192
    else:
        # Reaching the scoped device lookup proves endpoint body validation ran.
        assert response.status_code == 404, response.text
        assert response.json()["error"]["message"] == "Turtle not found"

    oversized = body.ljust(MINING_SELECTION_BODY_LIMIT + 1, b" ")
    response = client.post(path, content=oversized, headers=headers)
    assert response.status_code == 413
    assert response.json()["detail"] == "Mining selection request exceeds 2 MiB"


def test_largest_compact_mine_confirmation_fits_body_limit():
    # Max decimal coordinate widths and max ASCII ID lengths. All 32 shape
    # slots, 16,384 runs, 256 IDs per shape, Paint, Keep and corridor slots.
    block_types = [f"a:{'x' * 95}{i:03d}" for i in range(256)]
    runs = [
        {"y": -64, "z": -30_000_000 + i, "min_x": HOME["x"], "max_x": HOME["x"]}
        for i in range(16_384)
    ]
    painted = [
        HOME | {"z": -29_980_000 + i, "block_type": block_types[i]} for i in range(256)
    ]
    keep = [HOME | {"z": -29_979_000 + i} for i in range(256)]
    corridor = [
        HOME | {"z": -29_978_000 + i, "block_type": block_types[i]} for i in range(256)
    ]
    request = CreateMineWithAccess.model_validate(
        {
            "computer_id": 2**53 - 1,
            "expected_home": HOME,
            "selection": {
                "run_shapes": [
                    {"runs": runs[i : i + 512], "block_types": block_types}
                    for i in range(0, len(runs), 512)
                ],
                "painted": painted,
                "keep": keep,
            },
            "confirmed_access": {"cells": corridor, "dig_budget": 128},
        }
    )
    assert len(request.model_dump_json().encode()) < MINING_SELECTION_BODY_LIMIT


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", "/api/v1/auth/login"),
        ("POST", MINING + "/jobs/1/control"),
        ("POST", MINING + "/jobs/1/reconcile"),
        ("PUT", MINING + "/jobs"),
        ("PATCH", MINING + "/search"),
        ("POST", MINING + "/search/scan/other"),
    ],
)
def test_other_routes_keep_default_body_limit(client, method, path):
    response = client.request(method, path, content=b" " * 16_385)
    assert response.status_code == 413
    assert response.json()["detail"] == "Request exceeds 16 KiB"
