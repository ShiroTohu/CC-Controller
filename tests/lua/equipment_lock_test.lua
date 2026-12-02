local path = "computers/main/controller/equipment.lua"
local saved, values, calls = {}, {}, 0
local save_ok = true
settings = {
    get = function(key) return values[key] end,
    set = function(key, value) values[key] = value end,
    unset = function(key) values[key] = nil end,
    save = function()
        if not save_ok then return false end
        for key, value in pairs(values) do saved[key] = value end
        return true
    end,
}

local function boot()
    values = {}
    for key, value in pairs(saved) do values[key] = value end
    local equip = function() calls = calls + 1; return true end
    turtle = {
        equipLeft = equip, equipRight = equip,
        native = { equipLeft = equip, equipRight = equip },
        getEquippedLeft = function() return { name = "minecraft:diamond_pickaxe" } end,
        getEquippedRight = function() end,
    }
    return dofile(path)
end

local equipment = boot()
assert(equipment.set_lock("left", true, "minecraft:diamond_axe") == "error")
assert(equipment.set_lock("right", true, "computercraft:speaker") == "error")
assert(equipment.set_lock("left", true, "minecraft:diamond_pickaxe") == "accepted")
assert(equipment.locks().left and not equipment.locks().right)
assert(not turtle.equipLeft() and not turtle.native.equipLeft() and calls == 0)
assert(turtle.equipRight() and calls == 1)

equipment = boot()
assert(equipment.locks().left and not turtle.equipLeft())
save_ok = false
assert(equipment.set_lock("left", false) == "error" and not turtle.equipLeft())
save_ok = true
assert(equipment.set_lock("left", false) == "accepted" and turtle.equipLeft())

equipment = boot()
assert(not equipment.locks().left and turtle.native.equipLeft())
turtle.getEquippedLeft = nil
assert(dofile(path).locks() == nil)
print("Equipment locks reject swaps, persist on reboot, and recover from write failures")
