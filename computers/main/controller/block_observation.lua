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
    ladder = true, chest = true, barrel = true, furnace = true, smoker = true,
    lever = true, observer = true, dispenser = true, dropper = true, piston = true,
    hopper = true, bed = true, candle = true, lantern = true, torch = true,
    coral = true, head = true, skull = true, portal = true, repeater = true,
    comparator = true, sensor = true, wire = true, bulb = true,
}

-- The scanner cannot distinguish state variants. Use the block ID to decide
-- which nearby cells are worth inspecting during a scanner-guided route.
function observation.scan_candidate(name)
    return stateful[name:match("([a-z0-9]+)$")] == true
end

return observation
