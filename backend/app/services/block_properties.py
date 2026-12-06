"""Map-only overrides. Never merge these values into device observations."""

from fastapi import HTTPException

CARDINAL = frozenset(("north", "south", "east", "west"))
BOOLEAN = frozenset((True, False, "true", "false"))


def supported_properties(name):
    """Known Java property domains; unknown blocks may edit existing scalars."""
    block = name.rsplit(":", 1)[-1]
    domains = {}
    if block.endswith("_slab"):
        domains.update(type={"top", "bottom", "double"}, waterlogged=BOOLEAN)
    elif block.endswith("_stairs"):
        domains.update(
            facing=CARDINAL, half={"top", "bottom"},
            shape={"straight", "inner_left", "inner_right", "outer_left", "outer_right"},
            waterlogged=BOOLEAN,
        )
    elif block.endswith("_trapdoor"):
        domains.update(facing=CARDINAL, half={"top", "bottom"}, open=BOOLEAN, powered=BOOLEAN, waterlogged=BOOLEAN)
    elif block.endswith("_door"):
        domains.update(
            facing=CARDINAL, half={"upper", "lower"}, hinge={"left", "right"},
            open=BOOLEAN, powered=BOOLEAN,
        )
    elif block.endswith("_button"):
        domains.update(
            face={"floor", "wall", "ceiling"}, facing=CARDINAL,
            powered=BOOLEAN, pressed=BOOLEAN,
        )
    elif block == "lever":
        domains.update(face={"floor", "wall", "ceiling"}, facing=CARDINAL, powered=BOOLEAN)
    elif block in ("lantern", "soul_lantern"):
        domains.update(hanging=BOOLEAN, waterlogged=BOOLEAN)
    elif block.endswith("_pressure_plate"):
        if block in ("light_weighted_pressure_plate", "heavy_weighted_pressure_plate"):
            domains["power"] = frozenset((*range(16), *map(str, range(16))))
        else:
            domains["powered"] = BOOLEAN
    elif block == "wheat":
        domains["age"] = frozenset((*range(8), *map(str, range(8))))
    elif block in (
        "tall_grass", "large_fern", "sunflower", "lilac",
        "rose_bush", "peony", "pitcher_plant", "tall_seagrass",
    ):
        domains["half"] = {"lower", "upper"}
    elif block.endswith(("_log", "_wood", "_hyphae")) or block in (
        "crimson_stem", "warped_stem", "stripped_crimson_stem", "stripped_warped_stem",
        "bamboo_block", "stripped_bamboo_block",
    ):
        domains["axis"] = {"x", "y", "z"}
    elif block in ("ladder", "wall_torch", "soul_wall_torch", "redstone_wall_torch"):
        domains["facing"] = CARDINAL
    if block in ("redstone_torch", "redstone_wall_torch"):
        domains["lit"] = BOOLEAN
    return domains


def validate_properties(name, observed, manual, properties):
    domains = supported_properties(name)
    for key, value in properties.items():
        if value is None and key in manual:
            continue  # Clearing a legacy override must always remain possible.
        if key in domains:
            domain = domains[key]
            # bool is an int subclass: do not accept 1 for powered or True for age.
            valid = value is None or (
                value in domain
                and (type(value) is not bool or domain is BOOLEAN)
                and (domain is not BOOLEAN or type(value) is not int)
            )
        else:
            existing = observed if key in observed else manual
            valid = key in existing and (
                value is None or type(value) is type(existing[key])
            )
        if not valid:
            raise HTTPException(422, f"Unsupported property or value: {key}")


def remaining_manual(manual, *, name, replaced=False, observed=None):
    """Direct properties retire manual keys whether they agree or disagree."""
    if replaced or not manual:
        return None
    confirmed = set(observed or {})
    if name.endswith("_button") and confirmed.intersection(("powered", "pressed")):
        confirmed.update(("powered", "pressed"))
    return {key: value for key, value in manual.items() if key not in confirmed} or None
