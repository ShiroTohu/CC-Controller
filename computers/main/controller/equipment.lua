local equipment = {}
local supported = settings and turtle and turtle.getEquippedLeft and turtle.getEquippedRight
    and turtle.equipLeft and turtle.equipRight

local function key(side)
    return "cc_controller.equipment_lock." .. side
end

local function locked(side)
    return settings.get(key(side)) == true
end

if supported then
    local function guard(original, side)
        return function(...)
            if locked(side) then return false, "The " .. side .. " equipment is locked" end
            return original(...)
        end
    end
    for side, method in pairs({ left = "equipLeft", right = "equipRight" }) do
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
        local getter = side == "left" and turtle.getEquippedLeft or turtle.getEquippedRight
        local item = getter()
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

return equipment
