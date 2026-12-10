-- lua tests/lua/stationary_scan_test.lua
package.path = "computers/main/?.lua;" .. package.path
local stationary = require("controller/stationary_scan")
local geoscanner = require("controller/geoscanner")
local now, fuel, attempts, cooldown = 1000, 24, 0, 0
local pose = { x = -2, y = 63, z = 0, direction = "north" }
local scanner, on_scan, on_cost, scan_rows
local function point()
    return { x = pose.x, y = pose.y, z = pose.z, direction = pose.direction }
end
local services = {
    now = function() return now end,
    fuel = function() return fuel end,
    pose = point,
}
local scan = stationary.new(services, 4)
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
            return scan_rows or {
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

local function mask(...)
    local bytes = {}
    for _, index in ipairs({ ... }) do
        local byte = math.floor(index / 8) + 1
        bytes[byte] = (bytes[byte] or 0) + 2 ^ (index % 8)
    end
    local hex = {}
    for i = 1, 4493 do hex[i] = string.format("%02x", bytes[i] or 0) end
    return table.concat(hex)
end

local exact = command()
exact.max_rows = 1
exact.selection = {
    mask = mask(17965, 17971, 19057), -- (-3,0,0), (+3,0,0), (0,+1,0)
    ore_types = { "minecraft:iron_ore" },
}
result = scan(exact, alive)
assert(result.status == "ok" and #result.observations == 1)
assert(result.observations[1].name == "minecraft:iron_ore" and result.observations[1].x == 1)

now = now + 2000
local gap = command()
gap.selection = {
    mask = mask(17966, 17968, 17969), -- (-2,0,0), (0,0,0), (+1,0,0)
    ore_types = exact.selection.ore_types,
}
result = scan(gap, alive)
assert(result.status == "ok" and #result.observations == 1)
assert(result.observations[1].name == "minecraft:stone" and result.observations[1].x == -1)

local paid = attempts
for _, bad in ipairs({ "abc", string.rep("g0", 4493), string.rep("00", 4492) .. "02" }) do
    local invalid = command()
    invalid.selection = { mask = bad, ore_types = exact.selection.ore_types }
    assert(scan(invalid, alive).status == "error" and attempts == paid)
end
local mixed = command()
mixed.selection.mask = exact.selection.mask
assert(scan(mixed, alive).status == "error" and attempts == paid)

local full_scan = stationary.new(services, 16)
pose = { x = -29999984, y = -48, z = 29999984, direction = "south" }
fuel = "unlimited"
scan_rows = {
    { x = -16, y = -16, z = -16, name = "minecraft:iron_ore" },
    { x = 15, y = 16, z = 16, name = "minecraft:iron_ore" }, -- neighboring clear bit
    { x = 16, y = 16, z = 16, name = "minecraft:iron_ore" },
}
local boundaries = command()
boundaries.selection = { mask = mask(0, 35936), ore_types = exact.selection.ore_types }
result = full_scan(boundaries, alive)
assert(result.status == "ok" and result.radius == 16 and #result.observations == 2)
assert(result.observations[1].x == -30000000 and result.observations[1].y == -64)
assert(result.observations[2].z == 30000000 and result.observations[2].x == -29999968)

now = now + 2000
local manual = command()
manual.full, manual.selection = true, nil
scan_rows[#scan_rows + 1] = { x = 1, y = 0, z = 0, name = "minecraft:air" }
local sweep
result, sweep = full_scan(manual, alive)
assert(result.status == "ok" and result.radius == 16 and result.observations == nil)
assert(#sweep.rows == 3, "Upload the full unfiltered solid sweep rather than the Search sample")
local replay, duplicate_sweep = full_scan(manual, alive)
assert(replay == result and duplicate_sweep == nil)

-- Exercise the same fuel module wired into the stationary action worker.
local coal, selected, auto_refuel = 3, 5, true
settings = { get = function() return auto_refuel end }
turtle.getFuelLevel = function() return fuel end
turtle.getFuelLimit = function() return 30 end
turtle.getItemDetail = function(slot)
    if slot == 16 and coal > 0 then return { name = "minecraft:coal", count = coal } end
end
turtle.getSelectedSlot = function() return selected end
turtle.select = function(slot) selected = slot end
turtle.refuel = function(count)
    assert(selected == 16 and count == 1)
    coal = coal - count
    fuel = math.min(fuel + 80 * count, turtle.getFuelLimit())
    return true
end
services.refuel = require("controller/refuel").fill
local funded_scan = stationary.new(services, 4)
install(false)
fuel, cooldown, scan_rows = 23, 2000, nil
local paid_scan = command()
paid_scan.min_radius = 3
assert(funded_scan(paid_scan, alive).status == "cooldown" and coal == 3)
now = now + 2000
cooldown = 0
paid_scan = command()
paid_scan.min_radius = 3
result = funded_scan(paid_scan, alive)
assert(result.status == "ok" and result.radius >= 3 and fuel >= paid_scan.fuel_reserve)
assert(coal == 2 and selected == 5, "Refuel from slot 16 without leaving the inventory selection changed")
assert(funded_scan(paid_scan, alive) == result and coal == 2)

now = now + 2000
fuel, auto_refuel = 23, false
assert(funded_scan(command(), alive).status == "fuel" and coal == 2)
now = now + 2000
auto_refuel = true
local no_route = command()
no_route.fuel_reserve = nil
assert(funded_scan(no_route, alive).status == "fuel" and coal == 2, "A top-up cannot authorize an unknown return route")
now = now + 2000
local over_limit = command()
over_limit.fuel_reserve = 29
assert(funded_scan(over_limit, alive).status == "fuel" and coal == 2, "Do not burn coal for a scan the tank cannot fund")
now = now + 2000
on_cost = function() pose.direction = "west" end
assert(funded_scan(command(), alive).status == "stale" and coal == 2, "Recheck pose before consuming any coal")
now = now + 2000
on_cost = nil
fuel = 30
scanner.scanBlocks = function() return nil, "Not enough fuel for operation" end
assert(funded_scan(command(), alive).status == "fuel" and coal == 2, "Propagate a native fuel rejection")

now = now + 2000
install(false)
fuel = 24 -- Can already afford a small radius, but a manual sweep should top up to the cap.
local maximal = command()
maximal.full = true
result, sweep = funded_scan(maximal, alive)
assert(result.status == "ok" and result.radius == 4 and fuel == maximal.fuel_reserve)
assert(coal == 1 and selected == 5)

print("Lua stationary scan passed: full manual sweep, exact mask, legacy samples, fuel, cooldown, replay, expiry and pose")
