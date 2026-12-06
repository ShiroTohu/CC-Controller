local observation = {}
local facings = { north = true, east = true, south = true, west = true, up = true, down = true }

function observation.state(block)
    if type(block.state) ~= "table" then return nil end
    local state, count = {}, 0
    for key, value in pairs(block.state) do
        if type(key) == "string" and #key <= 64 and key:match("^[a-z0-9_]+$")
            and (type(value) == "boolean" or (type(value) == "string" and #value <= 128)
                or (type(value) == "number" and value == math.floor(value)
                    and value >= -2147483648 and value <= 2147483647)) then
            state[key] = value
            count = count + 1
            if count >= 64 then break end
        end
    end
    return count > 0 and state or nil
end

function observation.at(x, y, z, found, block)
    local state = found and observation.state(block) or nil
    local facing = state and state.facing
    return {
        x = x, y = y, z = z,
        name = found and block.name or "minecraft:air",
        direction = facings[facing] and facing or nil,
        state = state,
    }
end

local stateful = {
    slab = true, stairs = true, door = true, trapdoor = true, gate = true, fence = true,
    wall = true, pane = true, bars = true, log = true, wood = true, pillar = true,
    stem = true, hyphae = true, sign = true, button = true, plate = true, rail = true,
    ladder = true, chest = true, barrel = true, furnace = true, smoker = true, cauldron = true,
    lever = true, observer = true, dispenser = true, dropper = true, piston = true,
    hopper = true, bed = true, candle = true, lantern = true, torch = true,
    coral = true, head = true, skull = true, portal = true, repeater = true,
    comparator = true, sensor = true, wire = true, bulb = true, banner = true,
    hook = true, lamp = true,
}

local dynamic = {
    wheat = true, carrots = true, potatoes = true, beetroots = true, beetroot = true,
    nether_wart = true, cocoa = true, sweet_berry_bush = true,
    grass = true, short_grass = true, tall_grass = true, tallgrass = true,
    double_plant = true, sunflower = true, lilac = true, rose_bush = true, peony = true,
    large_fern = true, small_dripleaf = true, pitcher_crop = true, pitcher_plant = true,
    torchflower_crop = true, bamboo = true, cactus = true, sugar_cane = true, reeds = true,
    snow = true, snow_layer = true, vine = true, glow_lichen = true, sea_pickle = true,
    redstone_torch_on = true, redstone_torch_off = true,
    redstone_lamp_on = true, redstone_lamp_off = true,
    daylight_detector = true, daylight_detector_inverted = true, tripwire = true,
    piston_extension = true,
    light = true, respawn_anchor = true, cave_vines = true, cave_vines_plant = true,
    redstone_ore = true, deepslate_redstone_ore = true, vault = true,
}

-- The scanner cannot distinguish state variants. Use the block ID to decide
-- which nearby cells are worth inspecting during a scanner-guided route.
function observation.scan_candidate(name)
    if type(name) ~= "string" then return false end
    local id = name:match("^[^:]+:(.+)$") or name
    return dynamic[id] == true or stateful[id:match("([a-z0-9]+)$")] == true
        or id == "candle_cake" or id:match("_candle_cake$") ~= nil
end

return observation
