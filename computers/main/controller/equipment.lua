local equipment = {}
local equip_methods = { left = "equipLeft", right = "equipRight" }
local ender_modem = "computercraft:wireless_modem_advanced"
local wireless_modem = "computercraft:wireless_modem_normal"
local temporary_side
local mining_side
local supported = settings and turtle and turtle.getEquippedLeft and turtle.getEquippedRight
    and turtle.equipLeft and turtle.equipRight
local reservation_path = "/.controller-mine-reservation.json"

if fs and fs.exists then
    local ok, exists = pcall(fs.exists, reservation_path)
    if ok and exists then
        mining_side = "both" -- a damaged reservation must fail closed
        local file = fs.open(reservation_path, "r")
        if file then
            local decoded, value = pcall(textutils.unserializeJSON, file.readAll())
            file.close()
            if decoded and type(value) == "table" and (value.side == "left" or value.side == "right") then
                mining_side = value.side
            end
        end
    end
end

local function reserved(side)
    return mining_side == side or mining_side == "both"
end

function equipment.reserve_mining(side) mining_side = side end

local function key(side)
    return "cc_controller.equipment_lock." .. side
end

local function locked(side)
    return settings.get(key(side)) == true
end

local function equipped(side)
    local getter = side == "left" and turtle.getEquippedLeft or turtle.getEquippedRight
    return getter()
end

if supported then
    local function guard(original, side)
        return function(...)
            if reserved(side) or locked(side) then return false, "The " .. side .. " equipment is locked" end
            return original(...)
        end
    end
    for side, method in pairs(equip_methods) do
        turtle[method] = guard(turtle[method], side)
        if turtle.native and turtle.native ~= turtle and turtle.native[method] then
            turtle.native[method] = guard(turtle.native[method], side)
        end
    end
end

function equipment.locks()
    if supported then return { left = locked("left"), right = locked("right") } end
end

function equipment.set_lock(side, value, expected_item)
    if not supported then return "unsupported" end
    if (side ~= "left" and side ~= "right") or type(value) ~= "boolean" then return "error" end
    if side == temporary_side or reserved(side) then return "busy" end
    if value then
        local item = equipped(side)
        if not item or item.name ~= expected_item then return "error" end
    end
    if locked(side) == value then return "accepted" end
    local name = key(side)
    local previous = settings.get(name)
    settings.set(name, value)
    local ok, saved = pcall(settings.save)
    if ok and saved then return "accepted" end
    if previous == nil then settings.unset(name) else settings.set(name, previous) end
    return "error"
end

function equipment.can_equip()
    return not not (supported and turtle.getItemDetail and turtle.getItemSpace
        and turtle.getSelectedSlot and turtle.select)
end

local function room_for_swap(slot, source, old)
    if not old or source.count == 1 then return true end
    for index = 1, 16 do
        local item = turtle.getItemDetail(index)
        if not item or (item.name == old.name and item.nbt == old.nbt
            and (index == slot or turtle.getItemSpace(index) > 0)) then
            return true
        end
    end
    return false
end

local function swap(side, slot)
    local selected = turtle.getSelectedSlot()
    turtle.select(slot)
    local ok, success = pcall(turtle[equip_methods[side]])
    turtle.select(selected)
    return ok, success
end

function equipment.equip(command)
    if not equipment.can_equip() then return "unsupported" end
    local side, slot = command.side, command.slot
    local method = equip_methods[side]
    if not method or type(slot) ~= "number" or slot % 1 ~= 0 or slot < 1 or slot > 16 then
        return "error"
    end
    if locked(side) or side == temporary_side or reserved(side) then return "locked" end
    local old = equipped(side)
    local source = turtle.getItemDetail(slot)
    if not source or source.name ~= command.item or (old and old.name) ~= command.expected_equipped then
        return "stale_items"
    end
    -- CC:Tweaked drops the removed upgrade if there is no inventory space.
    if not room_for_swap(slot, source, old) then return "no_space" end
    local ok, success = swap(side, slot)
    if not ok then return "error" end
    return success and "accepted" or "invalid_upgrade"
end

local function same_item(a, b)
    return a and b and a.name == b.name and a.nbt == b.nbt
end

function equipment.with_ender_modem(locate)
    if not equipment.can_equip() then return nil, false end
    local candidates, old = {}, {}
    -- gps.locate uses the first wireless modem in rs.getSides() order.
    for _, side in ipairs(rs and rs.getSides() or { "right", "left" }) do
        if equip_methods[side] then
            local item = equipped(side)
            old[side] = item
            if item and item.name == ender_modem then return locate(), true end
            if not locked(side) and not reserved(side) then candidates[#candidates + 1] = side end
            if item and item.name == wireless_modem then
                if candidates[#candidates] == side then
                    table.remove(candidates)
                    table.insert(candidates, 1, side)
                end
                break
            end
        end
    end

    local inventory, source, empty = {}, nil, nil
    for slot = 1, 16 do
        local item = turtle.getItemDetail(slot)
        inventory[slot] = item
        if not item then empty = slot end
        if item and item.name == ender_modem and (not source or item.count == 1) then source = slot end
    end
    if not source then return nil, false end
    if #candidates == 2 and old[candidates[1]] and not old[candidates[2]] then
        candidates[1], candidates[2] = candidates[2], candidates[1]
    end
    for _, side in ipairs(candidates) do
        local previous = old[side]
        if (previous or empty or inventory[source].count == 1)
            and room_for_swap(source, inventory[source], previous) then
            temporary_side = side
            local swapped, installed = swap(side, source)
            if not swapped or not installed then
                temporary_side = nil
                return nil, false, "Could not equip Ender Modem"
            end
            local ok, result = pcall(locate)
            local restored, success = pcall(function()
                for slot = 1, 16 do
                    local item = turtle.getItemDetail(slot)
                    local before = inventory[slot]
                    if (not previous and not item) or (same_item(item, previous)
                        and (not same_item(before, previous) or item.count > before.count)) then
                        local called, replaced = swap(side, slot)
                        return called and replaced
                    end
                end
            end)
            temporary_side = nil
            if not restored or not success then error("Could not restore the upgrade after the GPS check", 0) end
            return ok and result or nil, true
        end
    end
    return nil, false, "No unlocked side or inventory space for a reversible Ender Modem swap"
end

return equipment
