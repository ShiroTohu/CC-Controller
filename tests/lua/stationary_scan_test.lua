-- lua tests/lua/stationary_scan_test.lua
package.path = "computers/main/?.lua;" .. package.path
local stationary = require("controller/stationary_scan")
local geoscanner = require("controller/geoscanner")
local now, fuel, attempts, cooldown = 1000, 24, 0, 0
local pose = { x = -2, y = 63, z = 0, direction = "north" }
local scanner, on_scan, on_cost
local function point()
    return { x = pose.x, y = pose.y, z = pose.z, direction = pose.direction }
end
local scan = stationary.new({
    now = function() return now end,
    fuel = function() return fuel end,
    pose = point,
}, 4)
peripheral = {
    getType = function(side) return side == "left" and scanner and "geoScanner" or nil end,
    wrap = function() return scanner end,
}
turtle = setmetatable({}, {
    __index = function(_, action) error("Unexpected turtle movement/equipment operation: " .. action) end,
})
local function install(free)
    scanner = {
        getConfiguration = function()
            return { operations = { scanBlocks = {
                getCost = function(radius)
                    if on_cost then on_cost() end
                    return free and 0 or radius * 2
                end,
                getCooldown = function() return cooldown end,
            } } }
        end,
        scanBlocks = function(radius)
            attempts = attempts + 1
            if on_scan then on_scan() end
            fuel = type(fuel) == "number" and fuel - (free and 0 or radius * 2) or fuel
            return {
                { x = 0, y = 0, z = 0, name = "computercraft:turtle_normal" },
                { x = 0, y = 1, z = 0, name = "minecraft:air" },
                { x = 1, y = 0, z = 0, name = "minecraft:stone" },
                { x = -1, y = 0, z = 0, name = "minecraft:iron_ore" },
                { x = -1, y = 0, z = 0, name = "minecraft:iron_ore" }, -- duplicate
                { x = 0, y = -1, z = -1, name = "minecraft:iron_ore" }, -- outside footprint
                { x = 3, y = 0, z = 0, name = "minecraft:iron_ore" },
            }
        end,
    }
end
local sequence = 0
local function command()
    sequence = sequence + 1
    return {
        request_id = string.format("%032x", sequence), expected = point(), expires_at_ms = now + 10000,
        min_radius = 1, max_rows = 2, fuel_reserve = 22,
        selection = {
            chunks = { { x = -1, z = 0 } }, min_y = 63, max_y = 64,
            ore_types = { "minecraft:iron_ore" },
        },
    }
end
local function alive() return true end

assert(scan(command(), alive).status == "missing" and attempts == 0)
now = now + 2000
install(false)
fuel = 23
assert(scan(command(), alive).status == "fuel" and attempts == 0)
now = now + 2000
fuel = 24
local first = command()
local result = scan(first, alive)
assert(result.status == "ok" and result.radius == 1 and fuel == 22)
assert(#result.observations == 2 and result.observations[1].name == "minecraft:iron_ore")
assert(result.observations[1].x == -3 and result.observations[2].name == "minecraft:air")
assert(scan(first, alive) == result and attempts == 1, "Repeating a command must not buy another scan")

now = now + 2000
cooldown = 3000
result = scan(command(), alive)
assert(result.status == "cooldown" and result.cooldown_ms == 3000 and attempts == 1)
now = now + 3000
cooldown, fuel = 0, 24
assert(scan(command(), alive).status == "ok" and attempts == 2, "A new explicit scan at the same pose is allowed")

now = now + 2000
install(true)
local unknown_return = command()
unknown_return.fuel_reserve = nil
assert(scan(unknown_return, alive).status == "ok" and fuel == 22, "Unknown return permits only a free scan")
now = now + 2000
local expired = command()
expired.expires_at_ms = now
assert(scan(expired, alive).status == "expired" and attempts == 3)
local stale = command()
stale.expected.x = stale.expected.x + 1
assert(scan(stale, alive).status == "stale" and attempts == 3)

on_cost = function() pose.direction = "east" end
assert(scan(command(), alive).status == "stale" and attempts == 3, "Recheck pose after the yielding cost probe")
on_cost = nil
now = now + 2000
on_scan = function() pose.direction = "south" end
local post = scan(command(), alive)
assert(post.status == "stale" and not post.observations and attempts == 4)
on_scan = nil

local explore = geoscanner.new(4)
assert(explore(point(), fuel, 0, now))
now = now + 2000
assert(not explore(point(), fuel, 0, now), "Exploration must still suppress same-pose scans")

local exact = command()
exact.max_rows = 1
exact.selection = {
    runs = {
        { y = 63, z = 0, min_x = -5, max_x = -5 },
        { y = 63, z = 0, min_x =  1, max_x =  1 },
        { y = 64, z = 0, min_x = -2, max_x = -2 },
    },
    ore_types = { "minecraft:iron_ore" },
}
result = scan(exact, alive)
assert(result.status == "ok" and #result.observations == 1)
assert(result.observations[1].name == "minecraft:iron_ore" and result.observations[1].x == 1)

now = now + 2000
local gap = command()
gap.selection = { runs = {
    { y = 63, z = 0, min_x = -4, max_x = -4 },
    { y = 63, z = 0, min_x = -2, max_x = -1 },
}, ore_types = exact.selection.ore_types }
result = scan(gap, alive)
assert(result.status == "ok" and #result.observations == 1)
assert(result.observations[1].name == "minecraft:stone" and result.observations[1].x == -1)

print("Lua stationary scan passed: sample, reserve, cooldown, repeat, replay, expiry, pose and exploration suppression")
