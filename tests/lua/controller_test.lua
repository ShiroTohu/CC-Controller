-- Run from the repository root: lua tests/lua/controller_test.lua
-- CC:Tweaked APIs are mocked; actual in-game verification is still required.
package.path = "computers/main/?.lua;" .. package.path

local function equal(actual, expected)
    assert(actual == expected, tostring(actual) .. " ~= " .. tostring(expected))
end
local function copy(value)
    if type(value) ~= "table" then return value end
    local result = {}
    for key, item in pairs(value) do result[key] = copy(item) end
    return result
end

local saved = { x = -1, y = 63, z = 0, direction = 1 }
local writes = 0
fs = {
    exists = function(path) equal(path, "position.json"); return true end,
    open = function(path, mode)
        equal(path, "position.json")
        return {
            readAll = function() return copy(saved) end,
            write = function(value) saved = copy(value); writes = writes + 1 end,
            close = function() end,
        }
    end,
}
textutils = { serializeJSON = copy, unserializeJSON = copy }
colors = { gray = 1, lightGray = 2, yellow = 3, red = 4, white = 5,
    black = 6, cyan = 7, lime = 8, orange = 9 }
local lines, tint, row = {}, nil, 1
local screen = {
    getSize = function() return 51, 19 end,
    isColor = function() return true end,
    setCursorPos = function(_, y) row = y end,
    setTextColor = function(value) tint = value end,
    setBackgroundColor = function() end,
    clearLine = function() lines[row] = {} end,
    write = function(text) lines[row] = { text = text, color = tint } end,
    setCursorBlink = function() end,
}
term = { current = function() return screen end }
local now = 0
os.epoch = function() return now end
os.getComputerID = function() return 7 end
os.getComputerLabel = function() return "Scout" end
local fail_next = false
turtle = {}
for _, action in ipairs({ "forward", "back", "up", "down", "turnLeft", "turnRight" }) do
    turtle[action] = function()
        if fail_next then fail_next = false; return false, "Movement obstructed" end
        return true
    end
end
for _, action in ipairs({ "inspect", "inspectUp", "inspectDown" }) do
    turtle[action] = function() return false, "No block" end
end

local controller = require("controller/turtle")
equal(writes, 0) -- Valid existing position does not prompt or rewrite on boot.
equal(controller.position.get().direction, "north")
turtle.forward()
equal(saved.z, -1)
turtle.turnLeft()
equal(saved.direction, 4)
turtle.forward()
equal(saved.x, -2)
turtle.turnRight()
equal(saved.direction, 1)
fail_next = true
local before = writes
local success, reason = turtle.forward()
equal(success, false)
equal(reason, "Movement obstructed")
equal(writes, before)
fail_next = true
turtle.turnRight()
equal(saved.direction, 1)

local logger = controller.logger
local config = require("controller/config")
for index = 1, 500 do logger.info(string.rep("x", 400) .. index) end
equal(#logger.entries, config.log_limit)
equal(#logger.pending, config.log_limit)
equal(#logger.entries[1].message, config.log_message_limit)
equal(writes, before) -- Logging creates no files.
logger.error("Visible error")
logger.status, logger.last_ack = "Connected", 0
logger.draw(controller.position.get(), "Idle")
equal(lines[1].text, "Scout")
equal(lines[2].color, colors.lime)
assert(lines[17].text:find("Visible error", 1, true))
equal(lines[17].color, colors.red)
logger.scroll(100000)
logger.draw(controller.position.get(), "Idle")
assert(logger.offset > 0)
logger.scroll(-100000)
equal(logger.offset, 0)

-- Cooperative scheduler simulates CC's network/heartbeat coroutines, including
-- a dropped connection followed by re-registration with the latest position.
sleep = function(seconds) now = now + seconds * 1000; coroutine.yield() end
parallel = {
    waitForAny = function(...)
        local tasks = {}
        for _, fn in ipairs({ ... }) do tasks[#tasks + 1] = coroutine.create(fn) end
        while true do
            for _, task in ipairs(tasks) do
                local ok, failure = coroutine.resume(task)
                if not ok then error(failure, 0) end
                if coroutine.status(task) == "dead" then return end
            end
            coroutine.yield()
        end
    end,
}
local connections, sent, drop = 0, {}, false
http = {
    websocket = function(url)
        assert(url:find("/computer/ws?id=7", 1, true))
        connections = connections + 1
        local incoming = {}
        return {
            send = function(packet)
                sent[#sent + 1] = copy(packet)
                if packet.message == "register" then
                    incoming[#incoming + 1] = { message = "registered" }
                elseif packet.message == "heartbeat" then
                    incoming[#incoming + 1] = { message = "heartbeat" }
                end
            end,
            receive = function()
                while #incoming == 0 do
                    if drop then drop = false; return nil end
                    coroutine.yield()
                end
                return table.remove(incoming, 1)
            end,
            close = function() end,
        }
    end,
}
for index = 1, 500 do controller.network.block("minecraft:stone", index, 62, 0) end
local task = coroutine.create(controller.network.run)
for _ = 1, 100 do
    local ok, failure = coroutine.resume(task)
    assert(ok, failure)
end
equal(connections, 1)
equal(logger.status, "Connected")
local block_count, heartbeat_count = 0, 0
for _, packet in ipairs(sent) do
    if packet.message == "block" then block_count = block_count + 1 end
    if packet.message == "heartbeat" then heartbeat_count = heartbeat_count + 1 end
end
equal(block_count, config.block_queue_limit)
assert(heartbeat_count > 0)
equal(sent[1].data.label, "Scout")
equal(sent[1].data.type, "turtle")
drop = true
turtle.up()
for _ = 1, 100 do
    local ok, failure = coroutine.resume(task)
    assert(ok, failure)
end
equal(connections, 2)
local latest
for _, packet in ipairs(sent) do
    if packet.message == "register" then latest = packet.data end
end
equal(latest.y, 64)
equal(logger.status, "Connected")
controller.network.close()
equal(logger.status, "Offline")
print("Lua controller tests passed: movement, failures, bounded/color/scroll logs, telemetry and reconnect")
