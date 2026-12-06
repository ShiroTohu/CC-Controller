local positioning = require("controller/positioning")
local logger = require("controller/logger")
local network = require("controller/websocket")
local equipment = require("controller/equipment")
local fuel = require("controller/refuel")

local function ender_location()
    return equipment.with_ender_modem(function() return positioning.locate(true) end)
end

local function report_gps(previous, fixed, warning)
    if warning then logger.warning(warning) end
    if not previous then return false end
    logger.warning(string.format("Ender GPS corrected %d %d %d to %d %d %d; facing unchanged",
        previous.x, previous.y, previous.z, fixed.x, fixed.y, fixed.z))
    return true
end

positioning.on_correction(network.position_corrected)
report_gps(positioning.setup(ender_location))
local moves_since_gps = 0
local mining = false
local last_refuel_failure

local original = {}
for _, name in ipairs({ "forward", "back", "up", "down", "turnLeft", "turnRight",
    "inspect", "inspectUp", "inspectDown" }) do
    original[name] = turtle[name]
end

local deltas = {
    north = { 0, 0, -1 }, east = { 1, 0, 0 }, south = { 0, 0, 1 }, west = { -1, 0, 0 },
}

local observation = require("controller/block_observation")
for _, name in ipairs({ "inspect", "inspectUp", "inspectDown" }) do
    turtle[name] = function()
        local found, data = original[name]()
        if mining then return found, data end
        local position = positioning.get()
        local delta = deltas[position.direction]
        if name == "inspectUp" then delta = { 0, 1, 0 }
        elseif name == "inspectDown" then delta = { 0, -1, 0 } end
        local row = observation.at(position.x + delta[1], position.y + delta[2], position.z + delta[3], found, data)
        network.block(row.name, row.x, row.y, row.z, row.direction, row.state)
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
        local started = os.epoch("utc")
        local success, reason = original[name](...)
        local duration = math.max(1, math.min(60000, os.epoch("utc") - started))
        local corrected = false
        if success then
            -- Never update coordinates for an unsuccessful Minecraft action.
            positioning.move(name)
            if not mining and name ~= "turnLeft" and name ~= "turnRight" then
                moves_since_gps = moves_since_gps + 1
                if moves_since_gps == 64 then
                    moves_since_gps = 0
                    corrected = report_gps(positioning.check_gps(ender_location))
                end
            end
            network.position_changed(name, duration)
            local position = positioning.get()
            logger.debug(string.format("%s -> %d %d %d %s", name,
                position.x, position.y, position.z, position.direction))
            if not mining then turtle.inspectAll() end
        else
            logger.warning(name .. " failed: " .. tostring(reason))
        end
        return success, reason, corrected
    end
end

return { position = positioning, logger = logger, network = network,
    refuel = function(minimum)
        local filled, failure = fuel.fill(minimum)
        if filled then network.position_changed() end
        if failure and failure ~= last_refuel_failure then
            logger.warning("Auto refuel failed: " .. tostring(failure))
        end
        last_refuel_failure = failure
    end,
    set_mining = function(active) mining = active end }
