package.path = "computers/main/?.lua;" .. package.path
local building = require("controller/building")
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
    move = function(source, target) assert(files[target] == nil); files[target], files[source] = files[source], nil end,
    open = function(path, mode) return {
        close = function() end,
        readAll = function() return copy(files[path]) end,
        write = function(value) assert(mode == "w"); files[path] = copy(value) end,
    } end,
}
textutils = { serializeJSON = copy, unserializeJSON = copy }
local pose = { x = -7, y = 63, z = 0, direction = "north" }
local world, selected, connection = nil, 4, 1
local inventory = { [2] = { name = "minecraft:stone", count = 2 } }
local placed, moved, inspect_hook, crash = 0, 0, nil, false
local bot = {
    getItemCount = function(slot) return inventory[slot] and inventory[slot].count or 0 end,
    getItemDetail = function(slot) return copy(inventory[slot]) end,
    getSelectedSlot = function() return selected end,
    select = function(slot) selected = slot; return true end,
    getFuelLevel = function() return 100 end,
    inspect = function()
        if inspect_hook then inspect_hook() end
        if world then return true, { name = world } end
        return false, "No block to inspect"
    end,
    place = function()
        assert(files["/.controller-build-action.json"].receipt.started)
        assert(selected == 2 and world == nil)
        placed, world = placed + 1, "minecraft:stone"
        inventory[2].count = inventory[2].count - 1
        if inventory[2].count == 0 then inventory[2] = nil end
        if crash then error("Lost result after native placement") end
        return true
    end,
    forward = function() moved = moved + 1; pose.z = pose.z - 1; return true end,
    dig = function() error("Build must never dig") end,
}
local executor, queued
local function start()
    executor = building.new({
        bot = bot, position = { get = function() return copy(pose) end },
        equipment = { locks = function() return {} end,
            reserve_mining = function() error("Build must not reserve mining tools") end },
        now = function() return 1000 end, connected = function() return connection end,
        available = function() return true end,
        dispatch = function(command) queued = command end,
    })
end
local token, run = string.rep("a", 32), string.rep("b", 32)
local function state(extra)
    local data = { job_id = 3, job_token = token, run_id = run,
        loader_side = "left", loader_item = "controller:build", active = true }
    for key, value in pairs(extra or {}) do data[key] = value end
    executor.on_state(data)
end
local function command(sequence, kind, block_type)
    return { job_id = 3, sequence = sequence, job_token = token,
        action_token = string.format("%032x", sequence), journal_id = executor.tick().journal_id,
        previous = executor.tick().receipt, run_id = run, kind = kind or "place",
        expected = copy(pose), target = { x = -7, y = 63, z = -1 },
        block_type = block_type or "minecraft:stone", expires_at_ms = 2000 }
end
local function arm(action)
    queued = nil
    state({ action = action })
    assert(not queued and executor.tick().receipt.action_token == action.action_token)
    action.execute = true
    state({ action = action })
    assert(queued == action)
    return action
end
start()
assert(executor.tick().build_protocol == 1 and executor.tick().inventory["2"].count == 2)
local first = arm(command(1))
executor.execute(first, connection, true)
local result = executor.tick().result
assert(placed == 1 and result.status == "ok" and result.observed == "minecraft:stone")
assert(selected == 4 and files["/.controller-mine-action.json"] == nil)
start()
state({ action = first })
executor.execute(first, connection, true)
assert(placed == 1 and executor.tick().result.sequence == 1, "Reconnect must not replay placement")
state({ ack = result })
assert(executor.tick().result == nil)

for index, obstacle in ipairs({"minecraft:chest", "minecraft:stone", "minecraft:water"}) do
    world = obstacle
    executor.execute(arm(command(index + 1)), connection, true)
    assert(placed == 1 and executor.tick().result.status == "blocked", "Never replace any existing block")
end
world = nil
inventory = {}
executor.execute(arm(command(5)), connection, true)
assert(placed == 1 and executor.tick().result.status == "blocked", "Missing supplies cannot place")
inventory[2] = { name = "minecraft:glass", count = 1 }
executor.execute(arm(command(6)), connection, true)
assert(placed == 1, "Never place a substituted slot item")
inventory[2] = { name = "minecraft:water_bucket", count = 1 }
executor.execute(arm(command(7, "place", "minecraft:water_bucket")), connection, true)
assert(placed == 1, "Usable items are not building blocks")

inventory[2] = { name = "minecraft:stone", count = 2 }
inspect_hook = function() connection = connection + 1 end
executor.execute(arm(command(8)), connection, true)
inspect_hook = nil
assert(placed == 1 and executor.tick().result.status == "stopped")
assert(executor.tick().result.unexecuted == "before_native")

world, crash = nil, true
local uncertain = arm(command(9))
executor.execute(uncertain, connection, true)
assert(placed == 2 and executor.tick().result.status == "uncertain")
start()
state({ action = uncertain })
executor.execute(uncertain, connection, true)
assert(placed == 2 and executor.tick().result.status == "uncertain", "Unknown native result must never replay")

local delayed = command(10)
state({ action = delayed })
state({ quiesce = { job_token = token, sequence = 10 } })
delayed.execute = true
state({ action = delayed })
executor.execute(delayed, connection, true)
assert(placed == 2 and executor.tick().quiescent_for == token .. ":10")
world = "minecraft:stone"
executor.execute(arm(command(11, "move")), connection, true)
assert(moved == 0 and placed == 2, "Build navigation never digs obstructions")
print("Build Lua: exact inventory, no replacement/dig, durable duplicate/disconnect/crash and fence checks passed")
