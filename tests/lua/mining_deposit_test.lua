package.path = "computers/main/?.lua;" .. package.path
local inventory = require("controller/mining_inventory")
local function copy(value)
    if type(value) ~= "table" then return value end
    local result = {}
    for key, item in pairs(value) do result[key] = copy(item) end
    return result
end

local slots = {
    [1] = { name = "minecraft:cobblestone", count = 10 },
    [2] = { name = "minecraft:coal", count = 8 },
    [3] = { name = "minecraft:diamond_pickaxe", count = 1 },
    [4] = { name = "mod:chunk_loader", count = 1 },
    [5] = { name = "minecraft:raw_iron", count = 2, nbt = "supplies" },
}
local selected, drops, full, capacity, verified, persisted = 7, 0, false, nil, true, nil
peripheral = {
    hasType = function(side, kind) assert(side == "front" and kind == "inventory"); return verified end,
    wrap = function() return { list = function() return {} end, size = function() return 27 end } end,
}
local bot = {
    getItemDetail = function(slot) return copy(slots[slot]) end,
    getItemCount = function(slot) return slots[slot] and slots[slot].count or 0 end,
    getSelectedSlot = function() return selected end,
    select = function(slot) selected = slot end,
    drop = function(count)
        drops = drops + 1
        local item = slots[selected]
        local key = item.name .. ":" .. tostring(item.nbt or "")
        assert(persisted[key] == 0, "The entitlement must be debited before the native drop")
        if full then return false end
        item.count = item.count - math.min(count, capacity or count)
        if item.count == 0 then slots[selected] = nil end
        return true
    end,
}
local cargo = { baseline = inventory.snapshot(bot), mined = {} }
local before = inventory.snapshot(bot)
slots[1].count = 15
slots[2].count = 11
slots[6] = { name = "minecraft:raw_iron", count = 4 }
inventory.credit(cargo, before, inventory.snapshot(bot))
assert(cargo.mined["minecraft:cobblestone:"] == 5)
assert(cargo.mined["minecraft:coal:"] == 3)
assert(cargo.mined["minecraft:raw_iron:"] == 4)
local function persist() persisted = copy(cargo.mined); return true end
local function unload(save)
    return inventory.unload(bot, cargo, "front", function() return true end, save or persist)
end
local status, done = unload()
assert(status == "ok" and not done and slots[1].count == 10 and selected == 7)
full = true
local reason
status, done, reason = unload()
assert(status == "blocked" and reason:find("full") and cargo.mined["minecraft:coal:"] == 3)
assert(slots[2].count == 11 and selected == 7)
full = false
status, done = unload()
assert(status == "ok" and not done and slots[2].count == 8, "Only newly mined coal is unloaded")
capacity = 2
status, done, reason = unload()
assert(status == "blocked" and slots[6].count == 2 and cargo.mined["minecraft:raw_iron:"] == 2)
capacity = nil
status, done = unload()
assert(status == "ok" and not done and not slots[6])
status, done = unload()
assert(status == "ok" and done)
assert(slots[2].count == 8 and slots[3].count == 1 and slots[4].count == 1 and slots[5].count == 2,
    "Original fuel, gear and NBT-distinct resources cannot be dropped")

-- Manual additions do not acquire an entitlement.
slots[8] = { name = "minecraft:diamond", count = 20 }
assert(select(2, unload()))
local prior_drops = drops
verified = false
status, done, reason = unload()
assert(status == "blocked" and reason:find("verifiable") and drops == prior_drops)
verified = true
assert(inventory.unload(bot, nil, "front", function() return true end, persist) == "blocked")
local wrap = peripheral.wrap
peripheral.wrap = function()
    return { list = function() error("Peripheral disconnected") end, size = function() return 27 end }
end
status, done, reason = unload()
assert(status == "blocked" and reason:find("verified") and drops == prior_drops)
peripheral.wrap = wrap

-- Journal failure is fail-closed: no native call follows an unsuccessful debit.
before = inventory.snapshot(bot)
slots[6] = { name = "minecraft:raw_iron", count = 4 }
inventory.credit(cargo, before, inventory.snapshot(bot))
assert(unload(function() return false end) == "stopped" and drops == prior_drops)
assert(slots[6].count == 4 and selected == 7)
print("Mining deposits: provenance, original supplies, fuel/gear, partial/full containers and durable debit passed")
