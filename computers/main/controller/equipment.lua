local equipment = {}
local equip_methods = { left = "equipLeft", right = "equipRight" }
local supported = settings and turtle and turtle.getEquippedLeft and turtle.getEquippedRight
    and turtle.equipLeft and turtle.equipRight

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
            if locked(side) then return false, "The " .. side .. " equipment is locked" end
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

function equipment.equip(command)
    if not equipment.can_equip() then return "unsupported" end
    local side, slot = command.side, command.slot
    local method = equip_methods[side]
    if not method or type(slot) ~= "number" or slot % 1 ~= 0 or slot < 1 or slot > 16 then
        return "error"
    end
    if locked(side) then return "locked" end
    local old = equipped(side)
    local source = turtle.getItemDetail(slot)
    if not source or source.name ~= command.item or (old and old.name) ~= command.expected_equipped then
        return "stale_items"
    end
    -- CC:Tweaked drops the removed upgrade if there is no inventory space.
    if not room_for_swap(slot, source, old) then return "no_space" end
    local selected = turtle.getSelectedSlot()
    turtle.select(slot)
    local ok, success = pcall(turtle[method])
    turtle.select(selected)
    if not ok then return "error" end
    return success and "accepted" or "invalid_upgrade"
end

return equipment
