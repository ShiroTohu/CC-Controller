-- lua tests/lua/startup_exploration_test.lua
-- Regression: CC:Tweaked loadfile chunks do not inherit program-level require.
local logs, started, homes_set, cancelled = {}, 0, 0, false
package.path = "computers/main/?.lua;" .. package.path
local remote, state, equip
local connection = 1
local equipped = 0
local has_coal, refueled = false, 0
local logger = { draw = function() end, scroll = function() end, offset = 0 }
for _, level in ipairs({ "info", "warning", "error" }) do
    logger[level] = function(message) logs[#logs + 1] = { level, message } end
end
package.loaded["controller/turtle"] = {
    logger = logger, position = { get = function() return { x = 0, y = 63, z = 0 } end },
    refuel = function()
        assert(has_coal)
        has_coal, refueled = false, refueled + 1
    end,
    network = { has_credentials = function() return true end, close = function() end,
        connected = function() return true end,
        connection_token = function() return connection end,
        set_manual_handler = function() end,
        set_mining_handlers = function() end,
        set_building_handlers = function() end,
        set_stationary_scan_handler = function() end,
        set_program_handler = function(handler, status, equip_handler)
            remote, state, equip = handler, status, equip_handler
        end,
        set_manual_handler = function() end,
        run = function() while true do coroutine.yield() end end },
}
package.loaded["controller/server_exploration"] = { run = function(stop, _, set_home)
    started = started + 1
    if set_home then homes_set = homes_set + 1 end
    assert(type(stop) == "function" and not stop())
    while not stop() do coroutine.yield() end
    cancelled = true
end }
package.loaded["controller/update"] = { run = function() while true do coroutine.yield() end end }
package.loaded["controller/refuel"] = { ready = function() return has_coal end }
package.loaded["controller/equipment"] = { equip = function()
    os.pullEvent("equip_complete")
    equipped = equipped + 1
    return "accepted"
end }
keys = { w = 1, s = 2, a = 3, d = 4, space = 5, leftShift = 6, pageUp = 7,
    pageDown = 8, ["end"] = 9, x = 10, q = 11, r = 12, e = 13, h = 14 }
local queued = {}
local now = 1000
fs = { exists = function() return false end }
os.startTimer = function() return 1 end
os.epoch = function() return now end
os.queueEvent = function(...) queued[#queued + 1] = { ... } end
os.pullEvent = function(filter)
    while true do
        local event = { coroutine.yield() }
        if not filter or event[1] == filter then return table.unpack(event) end
    end
end
loadfile = function() error("Raw loadfile chunks lack require; launch the exploration module instead") end
parallel = { waitForAny = function(...)
    local tasks = {}
    for _, fn in ipairs({ ... }) do
        local task = coroutine.create(fn)
        tasks[#tasks + 1] = task
        assert(coroutine.resume(task))
    end
    local equip_waiter, equip_result
    for _, key in ipairs({ keys.r, keys.x, "start", "duplicate", "pause", "start_disconnect",
        "lose_connection", "stale_start", "equip", "add_coal", "finish_equip", "idle_refuel", "stale_equip",
        keys.h, "hold_home", "expire_home", keys.h, "check_home", keys.h, keys.q, "after_quit" }) do
        if key == "start" then
            assert(state() == "idle" and remote("start") == "accepted")
            assert(state() == "exploring")
        elseif key == "duplicate" then
            assert(remote("start") == "already_running")
        elseif key == "pause" then
            assert(remote("pause") == "pausing" and state() == "pausing")
            queued[#queued + 1] = { "timer", 1 }
        elseif key == "stale_start" then
            assert(state() == "idle" and remote("start") == "accepted")
            connection = connection + 1 -- A replacement connection must not execute the queued start.
        elseif key == "start_disconnect" then
            assert(state() == "idle" and remote("start") == "accepted")
        elseif key == "lose_connection" then
            connection = connection + 1
            queued[#queued + 1] = { "timer", 1 }
        elseif key == "equip" or key == "stale_equip" then
            assert(state() == "idle")
            equip_waiter = coroutine.create(function()
                equip_result = equip({ request_id = "request", expires_at_ms = 2000 })
            end)
            assert(coroutine.resume(equip_waiter) and state() == "busy")
            if key == "stale_equip" then connection = connection + 1 end
        elseif key == "finish_equip" then
            assert(state() == "busy")
            assert(refueled == 0 and has_coal, "Don't refuel during an equipment swap")
            connection = connection + 1
            queued[#queued + 1] = { "equip_complete" }
        elseif key == "add_coal" then
            has_coal = true
            queued[#queued + 1] = { "turtle_inventory" }
        elseif key == "idle_refuel" then
            assert(state() == "idle")
            now = now + 1000
            queued[#queued + 1] = { "timer", 1 }
        elseif key == "hold_home" then
            queued[#queued + 1] = { "key", keys.h, true }
        elseif key == "expire_home" then
            assert(homes_set == 0, "Holding H must not confirm the new home")
            now = now + 11000
        elseif key == "check_home" then
            assert(homes_set == 0, "An expired confirmation must not set home")
        elseif key == "after_quit" then
            queued[#queued + 1] = { "timer", 1 }
        else queued[#queued + 1] = { "key", key } end
        while #queued > 0 do
            local event = table.remove(queued, 1)
            for _, task in ipairs(tasks) do
                local ok, reason = coroutine.resume(task, table.unpack(event))
                assert(ok, reason)
                if coroutine.status(task) == "dead" then return end
            end
            if equip_waiter and coroutine.status(equip_waiter) ~= "dead" then
                assert(coroutine.resume(equip_waiter, table.unpack(event)))
            end
        end
        if key == "finish_equip" then assert(equip_result == "accepted" and equipped == 1) end
        if key == "idle_refuel" then assert(refueled == 1 and not has_coal) end
        if key == "stale_equip" then assert(equip_result == "expired" and equipped == 1) end
    end
    error("Dashboard failed to quit")
end }
dofile("computers/main/startup.lua")
assert(started == 4, "Only valid local/remote starts launch; duplicates and stale starts must not")
assert(homes_set == 1, "Two fresh H presses must start with the current position as home")
assert(remote("start") == "busy", "Remote start cannot undo a local quit")
assert(cancelled, "X must reach the explorer's cancellation callback")
for _, log in ipairs(logs) do assert(log[1] ~= "error", log[2]) end
print("Lua startup regression passed: R launches module without loadfile, X cancels, Q exits")
