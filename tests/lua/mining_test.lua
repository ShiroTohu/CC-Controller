package.path = "computers/main/?.lua;" .. package.path
local mining = require("controller/mining")
local files = {}
local function copy(value)
    if type(value) ~= "table" then return value end
    local clone = {}
    for key, child in pairs(value) do clone[key] = copy(child) end
    return clone
end
fs = {
    exists = function(path) return files[path] ~= nil end,
    delete = function(path) files[path] = nil end,
    move = function(source, target)
        assert(files[target] == nil and files[source] ~= nil)
        files[target], files[source] = files[source], nil
    end,
    open = function(path, mode)
        return {
            close = function() end,
            readAll = function() return copy(files[path]) end,
            write = function(value) assert(mode == "w"); files[path] = copy(value) end,
        }
    end,
}
textutils = { serializeJSON = copy, unserializeJSON = copy }

local pose = { x = -4, y = 63, z = 0, direction = "north" }
local world, lock, loader, connection = "minecraft:stone", true, "test:loader", 1
local digs, moves, reserved, crash = 0, 0, nil, false
local inspect_hook
local bot = {
    getEquippedLeft = function() return { name = "minecraft:diamond_pickaxe" } end,
    getEquippedRight = function() return { name = loader } end,
    getItemCount = function() return 0 end,
    getFuelLevel = function() return 100 end,
    inspect = function()
        if inspect_hook then inspect_hook() end
        if not world then return false, "No block to inspect" end
        return true, { name = world, state = { waterlogged = world == "minecraft:tuff" } }
    end,
    forward = function() moves = moves + 1; pose.z = pose.z - 1; return true end,
    dig = function(side)
        assert(side == "left")
        assert(files["/.controller-mine-action.json"].receipt.started, "Native dig requires a durable start")
        digs, world = digs + 1, nil
        if crash then error("Lost native result") end
        return true
    end,
}
local executor, queued
local function start()
    executor = mining.new({
        bot = bot,
        position = { get = function() return copy(pose) end },
        equipment = {
            locks = function() return { right = lock } end,
            reserve_mining = function(side) reserved = side end,
        },
        now = function() return 1000 end,
        connected = function() return connection end,
        available = function() return true end,
        dispatch = function(command) queued = command end,
    })
end
local run = string.rep("d", 32)
local job_token = string.rep("f", 32)
local function state(extra)
    local data = { job_id = 3, job_token = job_token, run_id = run, loader_side = "right",
        loader_item = "test:loader", active = true }
    for key, value in pairs(extra or {}) do data[key] = value end
    executor.on_state(data)
end
local function command(sequence, kind, block)
    return {
        job_id = 3, sequence = sequence, run_id = run, kind = kind, block_type = block,
        job_token = job_token, action_token = string.format("%032x", sequence),
        journal_id = executor.tick().journal_id, previous = executor.tick().receipt,
        expected = copy(pose), target = { x = pose.x, y = pose.y, z = pose.z - 1 }, expires_at_ms = 2000,
    }
end
local function arm(action)
    action.execute = false
    queued = nil
    state({ action = action })
    assert(not queued and executor.tick().receipt.action_token == action.action_token)
    action.execute = true
    state({ action = action })
    assert(queued == action)
    return action
end
start()
world = "minecraft:grass_block"
local first = arm(command(1, "dig", world))
assert(queued == first and reserved == "right" and executor.tick().bound_job == 3)
executor.execute(queued, connection, true)
local acknowledged = executor.tick().result
assert(digs == 1 and acknowledged.status == "ok" and acknowledged.observed == "minecraft:air")
start() -- lost socket acknowledgement; recovered from disk without replay
state({ action = first })
executor.execute(first, connection, true)
assert(digs == 1 and executor.tick().result.sequence == 1)
state({ ack = acknowledged })
assert(executor.tick().result == nil)

world = "minecraft:chest"
executor.execute(arm(command(2, "dig", world)), connection, true)
assert(digs == 1 and executor.tick().result.status == "blocked")
world = "minecraft:tuff"
executor.execute(arm(command(3, "dig", world)), connection, true)
assert(digs == 1 and executor.tick().result.hazard)
world = "minecraft:water"
executor.execute(arm(command(4, "move")), connection, true)
assert(moves == 0 and executor.tick().result.status == "blocked")

world, lock = "minecraft:stone", false
executor.execute(arm(command(5, "dig", world)), connection, true)
assert(digs == 1 and executor.tick().result.status == "stopped")
lock = true
executor.stop()
state({ active = false })
state()
executor.execute(arm(command(6, "dig", world)), connection, true)
assert(digs == 1 and executor.tick().stop_run == run, "A stale state cannot undo local X")

run = string.rep("e", 32)
state()
executor.execute(arm(command(7, "dig", world)), connection - 1, true)
assert(digs == 1, "A command from a replaced socket cannot execute")
local other = command(8, "dig", world)
other.target.x = other.target.x + 1
executor.execute(arm(other), connection, true)
assert(digs == 1, "A checked action must be adjacent and faceable")

crash = true
local uncertain = command(9, "dig", world)
executor.execute(arm(uncertain), connection, true)
local original = files["/.controller-mine-action.json"].result
assert(digs == 2 and original.status == "uncertain" and original.observed == nil)
local fresh = executor.tick().result
assert(fresh.rechecked and fresh.observed == "minecraft:air")
world = "minecraft:granite"
assert(executor.tick().result.observed == fresh.observed, "The next tick must keep the read-back")
start()
state({ action = uncertain })
executor.execute(uncertain, connection, true)
local recheck = executor.tick().result
assert(digs == 2 and recheck.rechecked and recheck.observed == "minecraft:air")
state({ ack = { job_id = 3, sequence = 9, job_token = job_token, journal_id = recheck.journal_id,
    action_token = string.rep("0", 32) } })
assert(executor.tick().result.observed == "minecraft:air", "Wrong acknowledgements cannot clear evidence")
state({ ack = recheck })
assert(executor.tick().result == nil)

local unreceived = command(10, "dig", "minecraft:stone")
unreceived.armed = false
local journal_id = unreceived.journal_id
start()
assert(executor.tick().journal_id == journal_id, "Reboot must preserve the receipt journal identity")
state({ reconcile = unreceived })
assert(executor.tick().result.status == "stopped")
unreceived.execute = true
executor.execute(unreceived, connection, true)
assert(digs == 2, "Recovery must fence a delayed copy of a never-executed command")

world = "minecraft:granite"
local changed_host = command(11, "dig", "minecraft:stone")
changed_host.access = true
executor.execute(arm(changed_host), connection, true)
assert(digs == 2 and executor.tick().result.status == "blocked", "Access requires the exact live host ID")

world, crash = "minecraft:stone", false
local delayed = arm(command(12, "dig", world))
delayed.armed = true
state({ quiesce = { job_token = job_token, sequence = delayed.sequence }, reconcile = delayed })
assert(executor.tick().quiescent_for == job_token .. ":12")
assert(executor.tick().result.unexecuted and not files["/.controller-mine-action.json"].receipt.started)
executor.execute(delayed, connection, true)
start()
state({ action = delayed })
executor.execute(delayed, connection, true)
assert(digs == 2, "An explicit quiescence fence rejects delayed execution even across reboot")

local missing = command(13, "dig", world)
missing.armed = true
state({ quiesce = { job_token = job_token, sequence = 13 }, reconcile = missing })
assert(executor.tick().result.sequence == 12, "An armed action with no receipt must stay unresolved")

world = "minecraft:stone"
for index, stop in ipairs({
    function() executor.stop() end,
    function() connection = connection + 1 end,
}) do
    run = string.rep(tostring(index), 32)
    state()
    local returning = arm(command(13 + index, "move"))
    inspect_hook = stop
    executor.execute(returning, connection, true)
    inspect_hook = nil
    local stopped_return = executor.tick().result
    assert(moves == 0 and stopped_return.status == "stopped" and stopped_return.observed == world)
end

executor.on_state({ active = false })
assert(reserved == nil and not executor.reserved())
print("Mine Lua: durable result retry, uncertain reinspection, exact native checks, and local stop passed")
