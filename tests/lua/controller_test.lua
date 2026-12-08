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
local credential_writes = 0
local credential_file = { device_id = 7, credential = "test-device-secret", server_url = "http://localhost:8000" }
fs = {
    exists = function(path)
        if path:match("^/%.controller%-mine%-") or path:match("^/%.controller%-build%-") then return false end
        assert(path == "position.json" or path == "credentials.json")
        return true
    end,
    open = function(path, mode)
        assert(path == "position.json" or path == "credentials.json")
        return {
            readAll = function() return copy(path == "position.json" and saved or credential_file) end,
            write = function(value)
                if path == "position.json" then saved = copy(value); writes = writes + 1
                else credential_file = copy(value); credential_writes = credential_writes + 1 end
            end,
            close = function() end,
        }
    end,
}
textutils = { empty_json_array = {}, unserializeJSON = copy }
textutils.serializeJSON = function(value, options)
    if value.message == "file_result" then assert(options.unicode_strings and #value.data.data_hex <= 8192) end
    if value.message == "directory_result" then
        assert(options.unicode_strings == true)
        if #value.data.entries == 0 then assert(value.data.entries == textutils.empty_json_array) end
    end
    return copy(value)
end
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
setmetatable(term, { __index = screen })
local now = 0
os.epoch = function() return now end
os.time = function(clock) assert(clock == "ingame"); return 12 end
os.getComputerID = function() return 7 end
os.getComputerLabel = function() return "Scout" end
local fail_next = false
local action_duration = 400
turtle = {}
turtle.getFuelLevel = function() return 1234 end
turtle.getItemDetail = function(slot)
    if slot == 16 then return { name = "minecraft:coal", count = 32, nbt = "private" } end
end
turtle.getEquippedLeft = function() return { name = "minecraft:diamond_pickaxe", nbt = "private" } end
turtle.getEquippedRight = function() return { name = "computercraft:wireless_modem_normal" } end
for _, action in ipairs({ "forward", "back", "up", "down", "turnLeft", "turnRight" }) do
    turtle[action] = function()
        if fail_next then fail_next = false; return false, "Movement obstructed" end
        now = now + action_duration
        return true
    end
end
for _, action in ipairs({ "inspect", "inspectUp", "inspectDown" }) do
    turtle[action] = function() return false, "No block" end
end

local controller = require("controller/turtle")
local original_block = controller.network.block
local observation
controller.network.block = function(name, x, y, z) observation = { name, x, y, z } end
turtle.inspect()
equal(observation[1], "minecraft:air")
equal(observation[4], -1)
controller.network.block = original_block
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
logger.update_available = true
logger.draw(controller.position.get(), "Idle")
equal(lines[6].text, "Update available! Q, then run update.lua")
equal(lines[6].color, colors.yellow)
logger.update_available = false
logger.scroll(100000)
logger.draw(controller.position.get(), "Idle")
assert(logger.offset > 0)
logger.scroll(-100000)
equal(logger.offset, 0)

-- Cooperative scheduler simulates CC's network/heartbeat coroutines, including
-- a dropped connection followed by re-registration with the latest position.
os.pullEvent = function() return coroutine.yield() end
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
local connections, sent, drop, revoke = 0, {}, false, false
local socket_closed
os.pullEvent = function()
    if socket_closed then local event=socket_closed; socket_closed=nil; return table.unpack(event) end
    return coroutine.yield()
end
local inbound, program_calls = nil, 0
local manual_completed_at
controller.network.set_manual_handler(function(command)
    equal(command.action, "forward")
    turtle.forward()
    manual_completed_at = now
    return { request_id=command.request_id, status="ok", detail="" }
end)
controller.network.set_program_handler(function(action)
    program_calls = program_calls + 1
    return action == "start" and "accepted" or "pausing"
end, function() return "idle" end)
local throttled_at
http = {
    websocket = function(url, headers)
        assert(url:match("/computer/ws$"))
        equal(headers.Authorization, "Bearer " .. credential_file.credential)
        connections = connections + 1
        local incoming = {}
        inbound = incoming
        return {
            send = function(packet)
                sent[#sent + 1] = copy(packet)
                sent[#sent]._at = now
                if packet.message == "register" then
                    incoming[#incoming + 1] = { message = "registered" }
                elseif packet.message == "heartbeat" then
                    incoming[#incoming + 1] = { message = "heartbeat" }
                elseif packet.message == "block" and not throttled_at then
                    throttled_at = now
                    incoming[#incoming + 1] = { message = "throttled", data = { kind = "block", retry_after = 6 } }
                end
            end,
            receive = function()
                while #incoming == 0 do
                    if revoke then revoke = false; return { message = "enrollment_required" } end
                    if drop then
                        drop = false
                        socket_closed = {"websocket_closed", url, "Repeated invalid or excessive uploads", 1008}
                        coroutine.yield()
                        return nil
                    end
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
for _ = 1, 200 do
    local ok, failure = coroutine.resume(task)
    assert(ok, failure)
end
equal(connections, 1)
equal(logger.status, "Connected")
local block_count, heartbeat_count = 0, 0
for _, packet in ipairs(sent) do
    if packet.message == "block" then block_count = block_count + 1 end
    if packet.message == "heartbeat" then
        heartbeat_count = heartbeat_count + 1
        equal(packet.data.fuel, 1234)
        equal(packet.data.inventory["16"].count, 32)
        equal(packet.data.equipped.right, "computercraft:wireless_modem_normal")
    end
    if packet.message == "position" then
        equal(packet.data.inventory, nil)
        equal(packet.data.equipped, nil)
    end
end
equal(block_count, config.block_queue_limit)
assert(heartbeat_count > 0)
local next_block, heartbeat_during_backoff
for _, packet in ipairs(sent) do
    if packet.message == "block" and packet._at > throttled_at and not next_block then next_block = packet._at end
    if packet.message == "heartbeat" and packet._at > throttled_at and packet._at < throttled_at + 6000 then
        heartbeat_during_backoff = true
    end
end
assert(next_block >= throttled_at + 6000)
assert(heartbeat_during_backoff)
equal(sent[1].data.label, "Scout")
equal(sent[1].data.type, "turtle")
equal(sent[1].data.fuel, 1234)
equal(sent[1].data.inventory["16"].name, "minecraft:coal")
equal(sent[1].data.inventory["16"].nbt, nil)
equal(sent[1].data.inventory["1"], nil)
equal(sent[1].data.equipped.left, "minecraft:diamond_pickaxe")
equal(sent[1].data.equipped.nbt, nil)
equal(sent[1].data.program_control, 1)
equal(sent[1].data.manual_control, 1)
equal(sent[1].data.filesystem, 1)
equal(sent[1].data.file_read, 1)
equal(sent[1].data.game_time, 12)
equal(sent[1].data.program_status, "idle")
local function command(id, action, expires, program)
    inbound[#inbound + 1] = {message="program_control",data={request_id=id,program=program or "explorer",action=action,expires_at_ms=expires}}
    for _ = 1, 10 do assert(coroutine.resume(task)) end
    for index = #sent, 1, -1 do
        if sent[index].message == "program_result" and sent[index].data.request_id == id then return sent[index].data.status end
    end
    error("Missing program acknowledgement")
end
equal(command(string.rep("a",32), "start", now+5000), "accepted")
equal(command(string.rep("a",32), "start", now+5000), "accepted")
equal(program_calls, 1) -- Duplicate IDs never launch again.
equal(command(string.rep("b",32), "pause", now+5000), "pausing")
equal(command(string.rep("c",32), "start", now-1), "expired")
equal(command(string.rep("d",32), "start", now+5000, "shell"), "unsupported")
equal(program_calls, 2)
local manual_id = string.rep("9",32)
inbound[#inbound + 1] = { message="manual_control", data={request_id=manual_id, action="forward"} }
for _ = 1, 10 do assert(coroutine.resume(task)) end
local manual_reply, immediate_pose
for _,packet in ipairs(sent) do
    if packet.message=="manual_result" and packet.data.request_id==manual_id then manual_reply=packet end
    if packet.message=="position" and packet._at==manual_completed_at then immediate_pose=packet end
end
assert(manual_reply and immediate_pose,"Manual acknowledgement and completed position must both be published")
equal(manual_reply._at,manual_completed_at)
equal(immediate_pose.data.z,saved.z)
local previous_exists = fs.exists
fs.exists = function(path) return path == "/" end
fs.isDir = function(path) return path == "/" end
fs.list = function(path) equal(path, "/"); return { "startup.lua" } end
inbound[#inbound + 1] = { message = "directory_list", data = {
    request_id = string.rep("e",32), path = "/", offset = 0, expires_at_ms = now + 5000,
} }
for _ = 1, 10 do assert(coroutine.resume(task)) end
local directory_result
for _, packet in ipairs(sent) do
    if packet.message == "directory_result" then directory_result = packet.data end
end
assert(directory_result and directory_result.status == "ok")
equal(directory_result.entries[1].name, "startup.lua")
equal(directory_result.entries[1].directory, false)
fs.list = function() return {} end
inbound[#inbound + 1] = { message = "directory_list", data = {
    request_id = string.rep("f",32), path = "/", offset = 0, expires_at_ms = now + 5000,
} }
for _ = 1, 10 do assert(coroutine.resume(task)) end
local empty_result
for _, packet in ipairs(sent) do
    if packet.message == "directory_result" and packet.data.request_id == string.rep("f",32) then
        empty_result = packet.data
    end
end
assert(empty_result and empty_result.status == "ok" and #empty_result.entries == 0)
local previous_open = fs.open
fs.exists = function(path) return path == "/main.lua" end
fs.getSize = function() return 11 end
fs.open = function(path, mode)
    equal(path, "/main.lua"); equal(mode, "rb")
    return { read = function(count) equal(count,65537); return "print('hi')" end, close=function() end }
end
inbound[#inbound + 1] = { message = "file_read", data = {
    request_id = string.rep("1",32), path = "/main.lua", expires_at_ms = now + 5000,
} }
for _ = 1, 10 do assert(coroutine.resume(task)) end
local file_result
for _, packet in ipairs(sent) do if packet.message == "file_result" then file_result = packet.data end end
assert(file_result and file_result.status == "ok" and file_result.data_hex == "7072696e74282768692729")
fs.open = previous_open
fs.exists = previous_exists
equal(sent[1].data.turn_duration_ms, 400)
local first_connection_token = controller.network.connection_token()
drop = true
turtle.getFuelLevel = function() return "unlimited" end
turtle.getEquippedRight = function() end
turtle.up()
for _ = 1, 200 do
    local ok, failure = coroutine.resume(task)
    assert(ok, failure)
end
equal(connections, 2)
local diagnosed = false
for _,entry in ipairs(logger.entries) do
    if entry.message:find("Disconnected:",1,true) and entry.message:find("1008",1,true)
        and entry.message:find("Repeated invalid or excessive uploads",1,true) then diagnosed=true end
end
assert(diagnosed, "Disconnect logs must preserve the server close code and reason")
assert(controller.network.connection_token() ~= first_connection_token)
local latest
for _, packet in ipairs(sent) do
    if packet.message == "register" then latest = packet.data end
end
equal(latest.y, 64)
equal(latest.fuel, "unlimited")
equal(latest.equipped.left, "minecraft:diamond_pickaxe")
equal(latest.equipped.right, nil)
equal(logger.status, "Connected")
equal(credential_writes, 0)
-- The measured action time follows live server speed, without waiting a minute
-- or mistaking browser/network latency for Minecraft tick duration.
for _, duration in ipairs({ 800, 200 }) do
    action_duration = duration
    turtle.turnRight()
    for _ = 1, 20 do assert(coroutine.resume(task)) end
    local position_packet
    for _, packet in ipairs(sent) do
        if packet.message == "position" then position_packet = packet end
    end
    equal(position_packet.data.turn_duration_ms, duration)
end
local uploads = {}
http.post = function(options)
    assert(options.url:match("/api/v1/device/exploration/scan$"))
    equal(options.headers.Authorization, "Bearer " .. credential_file.credential)
    uploads[#uploads + 1] = { body = options.body, time = now }
    local throttled = #uploads == 2
    local response = {
        getResponseCode = function() return throttled and 429 or 200 end,
        getResponseHeaders = function() return { ["Retry-After"] = "6" } end,
        readAll = function() return { accepted = 4 } end,
        close = function() end,
    }
    if throttled then return nil, "Rate limited", response end
    if #uploads == 3 then controller.network.position_corrected() end
    return response
end
local function queue_scan(center)
    local rows = {}
    for offset = 1, 6 do
        rows[offset] = { x=center + offset, y=63, z=0, name="minecraft:stone" }
    end
    controller.network.queue_geoscan("transport-test", {
        center = { x=center, y=63, z=0 }, radius = 16, rows = rows,
    })
end
queue_scan(0)
for _ = 1, 10 do assert(coroutine.resume(task)) end
equal(#uploads, 2)
equal(#uploads[1].body.observations, 6)
equal(uploads[2].body.observations[1].x, 5)
queue_scan(16)
for _ = 1, 30 do assert(coroutine.resume(task)) end
equal(#uploads, 3)
assert(uploads[3].time >= uploads[2].time + 6000, "A new snapshot must respect the active upload backoff")
equal(uploads[3].body.observations[1].x, 17)
equal(#uploads[3].body.observations, 4)
-- The correction cleared the leftover snapshot, including while an upload was in flight.
for _ = 1, 10 do assert(coroutine.resume(task)) end
equal(#uploads, 3)
revoke = true
for _ = 1, 20 do assert(coroutine.resume(task)) end
equal(connections, 2)
assert(controller.network.enrollment_required)
read = function(mask) equal(mask, "*"); return "single-use-enrollment-key" end
http.post = function(url, data, headers)
    assert(url:match("/auth/device/enroll$"))
    equal(data.key, "single-use-enrollment-key")
    equal(headers["Content-Type"], "application/json")
    return { readAll = function() return { device_id = 7, credential = "replacement-device-secret" } end,
        close = function() end }
end
assert(controller.network.enroll())
equal(credential_writes, 1)
local transport_closed = false
http.post = function(options)
    assert(type(options) == "table" and options.url:match("/api/v1/device/exploration$"))
    equal(options.headers.Authorization, "Bearer " .. credential_file.credential)
    equal(options.headers["Content-Type"], "application/json")
    equal(options.timeout, 15)
    return { getResponseCode = function() return 200 end,
        readAll = function() return {run="transport-test",sequence=0,status="paused"} end,
        close = function() transport_closed = true end }
end
equal(controller.network.exploration({run="transport-test",sequence=0}).status, "paused")
assert(transport_closed)
local pending_before = controller.network.pending_blocks()
controller.network.set_server_exploration(true)
controller.network.block("minecraft:stone", 900, 63, 0)
equal(controller.network.pending_blocks(), pending_before)
controller.network.set_server_exploration(false)
for _, entry in ipairs(logger.entries) do
    assert(not entry.message:find("single-use-enrollment-key", 1, true))
    assert(not entry.message:find("replacement-device-secret", 1, true))
end
controller.network.close()
equal(logger.status, "Offline")

-- Boot dashboard stays idle; scrolling does not invoke movement or the scanner.
keys = { w = 1, s = 2, a = 3, d = 4, space = 5, leftShift = 6, pageUp = 7,
    pageDown = 8, ["end"] = 9, x = 10, q = 11, r = 12 }
os.startTimer = function() return 1 end
os.pullEvent = function(filter)
    while true do
        local event = { coroutine.yield() }
        if not filter or event[1] == filter then return table.unpack(event) end
    end
end
controller.network.run = function() while true do coroutine.yield() end end
package.loaded["controller/update"] = { run = function() while true do coroutine.yield() end end }
local boot_writes = writes
local draw = logger.draw
local offsets = {}
logger.draw = function(...)
    draw(...)
    offsets[#offsets + 1] = logger.offset
end
parallel.waitForAny = function(...)
    local tasks = {}
    for _, fn in ipairs({ ... }) do tasks[#tasks + 1] = coroutine.create(fn) end
    local events = { {}, { "key", keys.pageUp }, { "key", keys.pageDown },
        { "mouse_scroll", -1 }, { "key", keys["end"] }, { "key", keys.q } }
    for _, event in ipairs(events) do
        for _, child in ipairs(tasks) do
            local ok, failure = coroutine.resume(child, table.unpack(event))
            assert(ok, failure)
            if coroutine.status(child) == "dead" then return end
        end
    end
    error("Dashboard did not quit")
end
dofile("computers/main/startup.lua")
equal(writes, boot_writes)
equal(offsets[2], 8)
equal(offsets[3], 0)
equal(offsets[4], 3)
equal(offsets[5], 0)
local stop_checks = 0
package.loaded["controller/server_exploration"] = { run = function(stop)
    while not stop() do end
end }
assert(loadfile("computers/main/main.lua"))(function()
    stop_checks = stop_checks + 1
    return stop_checks >= 4
end)
equal(writes, boot_writes) -- Cancellation is passed through without issuing movement.
print("Lua controller tests passed: movement/failures, bounded/color/scroll logs, telemetry/reconnect, idle boot")
