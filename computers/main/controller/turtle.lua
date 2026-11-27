local positioning = require("controller/positioning")
local logger = require("controller/logger")
local network = require("controller/websocket")

positioning.setup()

local original = {}
for _, name in ipairs({ "forward", "back", "up", "down", "turnLeft", "turnRight",
    "inspect", "inspectUp", "inspectDown" }) do
    original[name] = turtle[name]
end

local deltas = {
    north = { 0, 0, -1 }, east = { 1, 0, 0 }, south = { 0, 0, 1 }, west = { -1, 0, 0 },
}

for _, name in ipairs({ "inspect", "inspectUp", "inspectDown" }) do
    turtle[name] = function()
        local found, data = original[name]()
        if found then
            local position = positioning.get()
            local delta = deltas[position.direction]
            if name == "inspectUp" then delta = { 0, 1, 0 }
            elseif name == "inspectDown" then delta = { 0, -1, 0 } end
            network.block(data.name, position.x + delta[1], position.y + delta[2],
                position.z + delta[3], data.state and data.state.facing)
        end
        return found, data
    end
end

function turtle.inspectAll()
    turtle.inspect()
    turtle.inspectUp()
    turtle.inspectDown()
end

for _, name in ipairs({ "forward", "back", "up", "down", "turnLeft", "turnRight" }) do
    turtle[name] = function(...)
        local success, reason = original[name](...)
        if success then
            -- Never update coordinates for an unsuccessful Minecraft action.
            positioning.move(name)
            network.position_changed()
            local position = positioning.get()
            logger.debug(string.format("%s -> %d %d %d %s", name,
                position.x, position.y, position.z, position.direction))
            turtle.inspectAll()
        else
            logger.warning(name .. " failed: " .. tostring(reason))
        end
        return success, reason
    end
end

return { position = positioning, logger = logger, network = network }
