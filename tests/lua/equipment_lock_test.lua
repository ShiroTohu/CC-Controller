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

local selected, equipped = 8, { name = "minecraft:diamond_pickaxe" }
local slots = { [3] = { name = "computercraft:speaker", count = 1 } }
local function swap()
    assert(selected == 3)
    local old = equipped
    equipped = slots[selected]
    slots[selected] = old
    return true
end
turtle = {
    equipLeft = swap, equipRight = swap,
    getEquippedLeft = function() return equipped end,
    getEquippedRight = function() end,
    getItemDetail = function(slot) return slots[slot] end,
    getItemSpace = function() return 0 end,
    getSelectedSlot = function() return selected end,
    select = function(slot) selected = slot end,
}
equipment = dofile(path)
local command = {
    side = "left", slot = 3, item = "computercraft:speaker",
    expected_equipped = "minecraft:diamond_pickaxe",
}
for slot = 1, 16 do
    if slot ~= 3 then slots[slot] = { name = "minecraft:stone", count = 64 } end
end
slots[3].count = 2
assert(equipment.equip(command) == "no_space" and selected == 8)
slots[3].count = 1
assert(equipment.set_lock("left", true, "minecraft:diamond_pickaxe") == "accepted")
assert(equipment.equip(command) == "locked" and selected == 8)
assert(equipment.set_lock("left", false) == "accepted")
assert(equipment.equip(command) == "accepted" and selected == 8)
assert(equipped.name == "computercraft:speaker" and slots[3].name == "minecraft:diamond_pickaxe")
assert(equipment.equip(command) == "stale_items" and selected == 8)
print("Equipment swaps preserve the selected slot and reject locked, stale, or full targets")

equipment = boot()
equipment.reserve_mining("left")
assert(not turtle.equipLeft() and not turtle.native.equipLeft())
assert(equipment.set_lock("left", false) == "busy")
assert(turtle.equipRight())
equipment.reserve_mining(nil)
assert(turtle.equipLeft())
