local path = "computers/main/controller/refuel.lua"
local values, saved = {}, {}
local accept_save = true
settings = {
    get = function(key) return values[key] end,
    set = function(key, value) values[key] = value end,
    unset = function(key) values[key] = nil end,
    save = function()
        if not accept_save then return false end
        saved = {}
        for key, value in pairs(values) do saved[key] = value end
        return true
    end,
}
local items = {
    [1] = {name = "minecraft:blaze_rod", count = 8},
    [3] = {name = "minecraft:coal", count = 3},
    [16] = {name = "minecraft:charcoal", count = 3},
}
local fuel, limit, slot = 0, 400, 13
local fail, reject
turtle = {
    getFuelLevel = function() return fuel end,
    getFuelLimit = function() return limit end,
    getSelectedSlot = function() return slot end,
    select = function(index) slot = index end,
    getItemDetail = function(index) return items[index] end,
    refuel = function(count)
        if fail then error("Runtime refuel failure") end
        if reject then return false, "Items not combustible" end
        local item = assert(items[slot])
        local units = ({
            ["minecraft:coal"] = 80, ["minecraft:charcoal"] = 80, ["minecraft:coal_block"] = 800,
        })[item.name]
        assert(units)
        assert(count <= item.count)
        item.count = item.count - count
        fuel = math.min(limit, fuel + units * count)
        if item.count == 0 then items[slot] = nil end
        return true
    end,
}

local refuel = dofile(path)
assert(refuel.enabled() and refuel.ready(), "Existing turtles default to enabled")
assert(refuel.fill() and fuel == 400 and slot == 13)
assert(not items[3] and items[16].count == 1 and items[1].count == 8)
fuel = 399
assert(not refuel.ready() and not refuel.fill(), "Do not waste coal to add one move")
assert(refuel.configure(false) == "accepted")
values = saved
refuel = dofile(path)
fuel = 0
assert(refuel.enabled() == false and not refuel.ready() and not refuel.fill())
accept_save = false
assert(refuel.configure(true) == "error" and refuel.enabled() == false)
accept_save = true
assert(refuel.configure(true) == "accepted")
fail = true
local changed, error_message = refuel.fill()
assert(not changed and error_message:find("Runtime refuel failure") and slot == 13)
fail, limit = false, 40
assert(refuel.fill() and fuel == 40, "A tiny configured fuel tank can still refuel from empty")
fuel, limit = 131, 200
items[16] = {name = "minecraft:charcoal", count = 2}
assert(not refuel.fill() and not refuel.fill(201) and items[16].count == 2)
assert(refuel.fill(180) and fuel == 200 and items[16].count == 1 and slot == 13,
     "A scan can request a specific affordable fuel level even with less than 80 units of room")

fuel, limit = 22, 100000
items[3], items[16] = {name = "minecraft:coal_block", count = 64}, {name = "minecraft:coal_block", count = 64}
assert(refuel.ready() and refuel.fill() and fuel == 99222 and slot == 13)
assert(not items[3] and items[16].count == 4 and not refuel.ready(), "Coal blocks add 800 fuel each without overfilling")
fuel, limit = 700, 1000
items[3], items[16] = {name = "minecraft:coal_block", count = 2}, {name = "minecraft:charcoal", count = 4}
assert(refuel.ready() and refuel.fill() and fuel == 940 and slot == 13)
assert(items[3].count == 2 and items[16].count == 1, "Skip a block that won't fit and look for smaller fuel items")
assert(refuel.fill(1000) and fuel == 1000, "A requested fuel target may use a block if it can reach the target")
fuel, reject = 0, true
changed, error_message = refuel.fill()
assert(not changed and error_message:find("Items not combustible", 1, true) and slot == 13)
reject = false
fuel = "unlimited"
assert(not refuel.ready() and not refuel.fill())
print("Auto refuel uses coal, charcoal and coal blocks, restores the slot, and persists opt-out")
