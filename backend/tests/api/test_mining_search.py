from concurrent.futures import ThreadPoolExecutor

import pytest

from app.models.blocks import Block
from tests.api.test_mining import HOME, JOBS, SCOPE, mine_post, register
from tests.api.test_mining import configured as configured
from tests.auth_helpers import device_connect

ORE = "minecraft:iron_ore"
SEARCH = "/api/v1/mining/search" + SCOPE


def survey(
    client,
    chunks=None,
    page=0,
    revision=None,
    *,
    runs=None,
    scope=SEARCH,
    status=200,
    ores=(ORE,),
):
    geometry = (
        {"runs": runs}
        if runs is not None
        else {"chunks": chunks, "min_y": 63, "max_y": 63}
    )
    response = client.post(
        f"{scope}&page={page}" + (f"&revision={revision}" if revision else ""),
        json=geometry | {"ore_types": ores},
    )
    assert response.status_code == status, response.text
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
    assert len(result.pop("revision")) == 64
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
    first = survey(client, chunks)
    second = survey(client, list(reversed(chunks)), 1, first["revision"])
    assert first["revision"] == second["revision"]
    assert first["observed_cells"] == second["observed_cells"] == 512
    assert first["next_page"] == 1 and second["next_page"] is None
    (left,), (right,) = first["veins"], second["veins"]
    anchor = {"x": -16, "y": 63, "z": 0}
    assert left["fragment"] == {"vein_anchor": anchor, "index": 1, "count": 2}
    assert right["fragment"] == {"vein_anchor": anchor, "index": 2, "count": 2}
    assert len(left["blocks"]) == len(right["blocks"]) == 256
    assert {row["x"] for row in left["blocks"]} == set(range(-16, 0))
    assert {row["x"] for row in right["blocks"]} == set(range(16))


def test_search_requires_revision_and_restarts_without_omitting_ore(client, session):
    chunks = [{"x": -1, "z": 0}, {"x": 0, "z": 0}]
    first_cell = mapped(-16, 0)
    extra = mapped(0, 0)  # The 257th coordinate, originally on page 1.
    session.add_all(
        [
            first_cell,
            extra,
            *[
                mapped(x, z)
                for x in range(-16, 0)
                for z in range(16)
                if (x, z) != (-16, 0)
            ],
        ]
    )
    session.commit()
    first = survey(client, chunks)
    assert first["next_page"] == 1
    assert len(first["veins"][0]["blocks"]) == 256
    survey(client, chunks, 1, status=422)

    # An in-place type change leaves the observation count and IDs unchanged,
    # but shifts all remaining ore onto page 0.
    first_cell.name = "minecraft:stone"
    session.commit()
    conflict = survey(client, chunks, 1, first["revision"], status=409)
    assert "restart from the first page" in conflict["error"]["message"]
    restarted = survey(client, chunks)
    assert restarted["revision"] != first["revision"]
    assert restarted["observed_cells"] == first["observed_cells"] == 257
    assert restarted["next_page"] is None
    (vein,) = restarted["veins"]
    assert len(vein["blocks"]) == 256
    assert vein["blocks"][-1] == {"x": 0, "y": 63, "z": 0, "block_type": ORE}


def test_search_revision_cannot_be_reused_for_another_query_or_scope(client):
    chunks = [{"x": -1, "z": 0}]
    revision = survey(client, chunks)["revision"]
    survey(client, [{"x": 0, "z": 0}], 1, revision, status=409)
    survey(client, chunks, 1, revision, ores=("minecraft:gold_ore",), status=409)
    survey(
        client,
        chunks,
        1,
        revision,
        scope=SEARCH.replace("minecraft:overworld", "minecraft:the_nether"),
        status=409,
    )


def test_exact_search_returns_only_selected_observations(client, session):
    runs = [
        {"y": 63, "z": -1, "min_x": -9, "max_x": -9},
        {"y": 63, "z": -1, "min_x": -7, "max_x": -7},
    ]
    session.add_all([mapped(-9, -1), mapped(-8, -1), mapped(-7, -1)])
    session.commit()
    page = survey(client, runs=runs)
    assert page["volume"] == page["observed_cells"] == 2
    assert [vein["anchor"]["x"] for vein in page["veins"]] == [-9, -7]
    assert all("fragment" not in vein for vein in page["veins"])
    survey(client, runs=runs[:1], page=1, revision=page["revision"], status=409)
    survey(client, runs=list(reversed(runs)), status=422)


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
