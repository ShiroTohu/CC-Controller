from concurrent.futures import ThreadPoolExecutor

import pytest

from app.models.blocks import Block
from tests.api.test_mining import HOME, JOBS, SCOPE, mine_post, register
from tests.api.test_mining import configured as configured
from tests.auth_helpers import device_connect

ORE = "minecraft:iron_ore"
SEARCH = "/api/v1/mining/search" + SCOPE


def survey(client, chunks, page=0):
    response = client.post(
        f"{SEARCH}&page={page}",
        json={"chunks": chunks, "min_y": 63, "max_y": 63, "ore_types": [ORE]},
    )
    assert response.status_code == 200, response.text
    return response.json()


def mapped(x, z, name=ORE, **scope):
    return Block(
        **(dict(x=x, y=63, z=z, name=name, org_id=1, owner_id=1, world_id=1) | scope)
    )


def test_search_bounds_coverage_and_scope(client, session):
    chunks = [{"x": -2, "z": -1}, {"x": 0, "z": -1}]
    assert survey(client, chunks)["status"] == "not_surveyed"
    session.add_all(
        [
            mapped(-32, -16, "minecraft:air"),
            mapped(-16, -16),  # gap between the two selected chunks
            mapped(-30, -16, dimension="minecraft:the_nether"),
            mapped(-31, -16, owner_id=2, org_id=2),
        ]
    )
    session.commit()
    result = survey(client, chunks)
    assert result == {
        "volume": 512,
        "observed_cells": 1,
        "unobserved_cells": 511,
        "status": "no_ore_observed",
        "source": "map_observations",
        "veins": [],
        "next_page": None,
    }


def test_large_vein_pages_label_fragments_and_keep_exact_cells(client, session):
    chunks = [{"x": -1, "z": 0}, {"x": 0, "z": 0}]
    session.add_all([mapped(x, z) for x in range(-16, 16) for z in range(16)])
    session.commit()
    first, second = (survey(client, chunks, page) for page in (0, 1))
    assert first["observed_cells"] == second["observed_cells"] == 512
    assert first["next_page"] == 1 and second["next_page"] is None
    (left,), (right,) = first["veins"], second["veins"]
    anchor = {"x": -16, "y": 63, "z": 0}
    assert left["fragment"] == {"vein_anchor": anchor, "index": 1, "count": 2}
    assert right["fragment"] == {"vein_anchor": anchor, "index": 2, "count": 2}
    assert len(left["blocks"]) == len(right["blocks"]) == 256
    assert {row["x"] for row in left["blocks"]} == set(range(-16, 0))
    assert {row["x"] for row in right["blocks"]} == set(range(16))


@pytest.mark.usefixtures("configured")
def test_search_results_can_be_confirmed_as_exact_paint_and_stale_results_fail(
    client, session
):
    original = mapped(-7, -1)
    session.add(original)
    session.commit()
    veins = survey(client, [{"x": -1, "z": -1}])["veins"]
    selected = veins[0]["blocks"]
    assert selected == [{"x": -7, "y": 63, "z": -1, "block_type": ORE}]
    with device_connect(client, 77) as socket, ThreadPoolExecutor() as executor:
        register(socket)
        draft = {
            "computer_id": 77,
            "expected_home": HOME,
            "selection": {"painted": selected},
        }
        original.name = "minecraft:air"
        session.commit()
        conflict = mine_post(client, executor, socket, JOBS, draft)
        assert conflict.status_code == 409
        original.name = ORE
        session.commit()
        response = mine_post(client, executor, socket, JOBS, draft)
        assert response.status_code == 200 and response.json()["total"] == 1
