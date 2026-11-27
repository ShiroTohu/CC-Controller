-- lua tests/lua/exploration_test.lua
-- Deterministic voxel-world simulation: no Minecraft instance required.
package.path = "computers/main/?.lua;" .. package.path
local explorer = require("controller/exploration")
local planner = require("controller/pathfinding")
local function copy(value)
    if type(value) ~= "table" then return value end
    local result = {}; for k, v in pairs(value) do result[k] = copy(v) end; return result
end
local function simulation(options)
    options = options or {}
    local pos = { x = -2, y = 1, z = 0, direction = "north" }
    local home, saved, moves, fuel = copy(pos), nil, 0, options.fuel or 10000
    local logs, slept, attempts, writes = {}, 0, {}, 0
    local directions = { "north", "east", "south", "west" }
    local deltas = { north = { 0, 0, -1 }, east = { 1, 0, 0 }, south = { 0, 0, 1 }, west = { -1, 0, 0 } }
    local function block(p)
        if options.world then return options.world(p) end
        if math.abs(p.x) > 3 or math.abs(p.z) > 3 or p.y < -2 or p.y > 3 then return "minecraft:stone" end
        -- Surface, a cave mouth, a vertical shaft and a connected chamber.
        if p.y <= 0 then
            if p.x == 2 and p.z == 0 then return nil end
            if p.y < 0 and p.x >= 1 and p.x <= 2 and p.z >= 0 and p.z <= 1 then return nil end
            return "minecraft:stone"
        end
        if p.x == 0 and p.z == -1 and p.y <= 2 then return "minecraft:oak_log" end
        if p.y == 3 and p.x >= -1 and p.x <= 1 and p.z >= -2 and p.z <= 0 then return "minecraft:oak_leaves" end
        if p.x == -1 and p.z == 2 and p.y == 1 then return "minecraft:water" end
        return nil
    end
    local bot = {}
    for name, delta in pairs({ inspectUp = { 0, 1, 0 }, inspectDown = { 0, -1, 0 }, inspect = false }) do
        bot[name] = function()
            local kind = block(planner.neighbor(pos, delta or deltas[pos.direction]))
            return kind ~= nil, kind and { name = kind } or "No block to inspect"
        end
    end
    for name, delta in pairs({ up = { 0, 1, 0 }, down = { 0, -1, 0 }, forward = false }) do
        bot[name] = function()
            local next_pos = planner.neighbor(pos, delta or deltas[pos.direction])
            local key = planner.key(pos) .. ">" .. planner.key(next_pos)
            attempts[key] = (attempts[key] or 0) + 1
            if options.blocked then return false, "Entity obstructed" end
            assert(not block(next_pos), "must never enter a solid, leaf or liquid")
            assert(fuel == "unlimited" or fuel > 0, "must not run out of fuel")
            pos.x, pos.y, pos.z = next_pos.x, next_pos.y, next_pos.z
            moves = moves + 1
            if type(fuel) == "number" then fuel = fuel - 1 end
            return true
        end
    end
    for name, shift in pairs({ turnRight = 1, turnLeft = -1 }) do
        bot[name] = function()
            for i, heading in ipairs(directions) do
                if pos.direction == heading then pos.direction = directions[(i - 1 + shift) % 4 + 1]; break end
            end
            return true
        end
    end
    bot.getFuelLevel = function() return fuel end
    bot.dig = function() error("exploration must not dig") end
    local services = {
        turtle = bot, position = { get = function() return copy(pos) end },
        network = { identity = function() return options.scope or "test-device:1" end,
            pending_blocks = function() return options.backlog and 128 or 0 end },
        logger = {}, config = { block_queue_limit = 128, exploration = {
            radius = 6, depth = 4, height = 3, max_cells = options.max_cells or 1000,
            max_steps = options.max_steps or 10000, fuel_reserve = 10 } },
        store = { load = function() return copy(saved) end,
            save = function(state) saved = copy(state); writes = writes + 1 end },
        sleep = function() slept = slept + 1 end,
    }
    for _, name in ipairs({ "info", "warning" }) do services.logger[name] = function(text) logs[#logs + 1] = text end end
    return {
        run = function(stop) explorer.run(stop or function() return false end, services) end,
        state = function() return saved end, position = function() return pos end,
        moves = function() return moves end, home = home, attempts = attempts, logs = logs,
        services = services, pauses = function() return slept end,
        refuel = function(amount) fuel = amount end,
    }
end

local sim = simulation()
sim.run()
assert(planner.distance(sim.position(), sim.home) == 0, "must finish at home")
local state = sim.state()
assert(state.scanned["0,1,0"], "must explore beneath the canopy, not treat leaves as terrain")
assert(state.scanned["1,-2,1"], "must discover the connected cave chamber")
assert(state.cells["0,1,-1"] == "minecraft:oak_log")
assert(state.cells["-1,1,2"] == "minecraft:water")
assert(sim.moves() > 20 and sim.moves() < 1000)

local paused = simulation()
paused.run(function() return paused.moves() >= 8 end)
assert(paused.moves() == 8, "pause after a completed movement, never mid-action")
assert(paused.state())
paused.run()
assert(paused.state().scanned["1,-2,1"], "resume saved frontier progress")
assert(planner.distance(paused.position(), paused.home) == 0)

local low = simulation({ fuel = 28 })
low.run()
assert(planner.distance(low.position(), low.home) == 0, "fuel reserve must trigger return")
assert(low.moves() > 0 and low.moves() <= 18)
local capped = simulation({ max_cells = 30 })
capped.run()
assert(planner.distance(capped.position(), capped.home) == 0, "map cap must return, not strand turtle")
local size = 0; for _ in pairs(capped.state().cells) do size = size + 1 end
assert(size <= 30)
capped.services.config.exploration.max_cells = 1000
capped.run()
assert(capped.state().scanned["1,-2,1"], "raising the cell cap must resume an incomplete survey")
local limited = simulation({ max_steps = 5 })
limited.run()
assert(planner.distance(limited.position(), limited.home) == 0, "step cap must allow remaining return moves")

local blocked = simulation({ blocked = true })
blocked.run()
assert(blocked.moves() == 0)
for _, attempts in pairs(blocked.attempts) do assert(attempts <= 3, "entity retries must be bounded per edge") end
local pending = simulation({ backlog = true })
pending.run(function() return pending.pauses() >= 3 end)
assert(pending.moves() == 0, "upload backpressure pauses movement instead of dropping map observations")
local unlimited = simulation({ fuel = "unlimited", max_steps = 5 })
unlimited.run()
assert(planner.distance(unlimited.position(), unlimited.home) == 0)
local wrong_scope = simulation({ max_steps = 5 })
wrong_scope.run()
local before = wrong_scope.moves()
wrong_scope.services.network.identity = function() return "another-device:2" end
assert(not pcall(wrong_scope.run), "must not reuse another enrollment's checkpoint")
assert(wrong_scope.moves() == before)
local replay = simulation({ max_steps = 5 })
replay.run()
replay.state().pending = { { name = "minecraft:stone", x = 0, y = 0, z = 0 } }
local replayed = false
replay.services.network.block = function(name, x, y, z)
    assert(name == "minecraft:stone" and x == 0 and y == 0 and z == 0)
    replayed = true
end
replay.run()
assert(replayed, "must replay checkpointed pending observations on restart")
print("Lua exploration simulations passed: trees, caves, liquids, resume, fuel/size/step bounds, obstruction and upload backpressure")
