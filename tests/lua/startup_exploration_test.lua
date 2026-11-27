-- lua tests/lua/startup_exploration_test.lua
-- Regression: CC:Tweaked loadfile chunks do not inherit program-level require.
local logs, started, cancelled = {}, 0, false
local remote, state
local connection = 1
local logger = { draw = function() end, scroll = function() end, offset = 0 }
for _, level in ipairs({ "info", "warning", "error" }) do
    logger[level] = function(message) logs[#logs + 1] = { level, message } end
end
package.loaded["controller/turtle"] = {
    logger = logger, position = { get = function() return { x = 0, y = 63, z = 0 } end },
    network = { has_credentials = function() return true end, close = function() end,
        connected = function() return true end,
        connection_token = function() return connection end,
        set_program_handler = function(handler, status) remote, state = handler, status end,
        run = function() while true do coroutine.yield() end end },
}
package.loaded["controller/server_exploration"] = { run = function(stop)
    started = started + 1
    assert(type(stop) == "function" and not stop())
    while not stop() do coroutine.yield() end
    cancelled = true
end }
package.loaded["controller/update"] = { run = function() while true do coroutine.yield() end end }
keys = { w = 1, s = 2, a = 3, d = 4, space = 5, leftShift = 6, pageUp = 7,
    pageDown = 8, ["end"] = 9, x = 10, q = 11, r = 12, e = 13 }
local queued = {}
os.startTimer = function() return 1 end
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
    for _, key in ipairs({ keys.r, keys.x, "start", "duplicate", "pause", "start_disconnect", "lose_connection", "stale_start", keys.q }) do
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
        else queued[#queued + 1] = { "key", key } end
        while #queued > 0 do
            local event = table.remove(queued, 1)
            for _, task in ipairs(tasks) do
                local ok, reason = coroutine.resume(task, table.unpack(event))
                assert(ok, reason)
                if coroutine.status(task) == "dead" then return end
            end
        end
    end
    error("Dashboard failed to quit")
end }
dofile("computers/main/startup.lua")
assert(started == 3, "Only valid local/remote starts launch; duplicates and stale starts must not")
assert(remote("start") == "busy", "Remote start cannot undo a local quit")
assert(cancelled, "X must reach the explorer's cancellation callback")
for _, log in ipairs(logs) do assert(log[1] ~= "error", log[2]) end
print("Lua startup regression passed: R launches module without loadfile, X cancels, Q exits")
