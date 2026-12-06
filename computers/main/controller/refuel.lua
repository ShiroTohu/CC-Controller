local refuel = {}
local key = "cc_controller.auto_refuel"
local piece_fuel = 80
local fuel_per_item = {
    ["minecraft:coal"] = piece_fuel,
    ["minecraft:charcoal"] = piece_fuel,
    ["minecraft:coal_block"] = 800,
}

function refuel.enabled()
    if not (settings and turtle and turtle.getFuelLevel and turtle.getFuelLimit
        and turtle.getItemDetail and turtle.getSelectedSlot and turtle.select and turtle.refuel) then return nil end
    return settings.get(key) ~= false
end

function refuel.configure(enabled)
    local current = refuel.enabled()
    if current == nil then return "unsupported" end
    if type(enabled) ~= "boolean" then return "error" end
    if current == enabled then return "accepted" end
    local previous = settings.get(key)
    settings.set(key, enabled)
    local ok, saved = pcall(settings.save)
    if ok and saved then return "accepted" end
    if previous == nil then settings.unset(key) else settings.set(key, previous) end
    return "error"
end

local function tank(minimum)
    if not refuel.enabled() then return end
    local fuel, limit = turtle.getFuelLevel(), turtle.getFuelLimit()
    if type(fuel) ~= "number" or type(limit) ~= "number" or limit <= fuel then return end
    if minimum and (minimum > limit or minimum <= fuel) then return end
    return fuel, limit
end

local function amount_to_burn(fuel, limit, units, minimum)
    if minimum then
        -- A requested operation can justify wasting some fuel near the cap.
        return math.ceil((minimum - fuel) / units)
    end
    -- Use a full item's worth of room, except to recover from an empty tank.
    return math.max(fuel == 0 and 1 or 0, math.floor((limit - fuel) / units))
end

function refuel.ready()
    local fuel, limit = tank()
    if not fuel or amount_to_burn(fuel, limit, piece_fuel) == 0 then return false end
    for slot = 1, 16 do
        local item = turtle.getItemDetail(slot)
        local units = item and fuel_per_item[item.name]
        if units and amount_to_burn(fuel, limit, units) > 0 then return true end
    end
    return false
end

-- Call only from the action worker, at a point where it owns the selected slot.
function refuel.fill(minimum)
    local fuel, limit = tank(minimum)
    if not fuel or amount_to_burn(fuel, limit, piece_fuel, minimum) == 0 then return false end
    local original = turtle.getSelectedSlot()
    local changed, rejection = false, nil
    local ok, failure = pcall(function()
        for slot = 1, 16 do
            local item = turtle.getItemDetail(slot)
            local units = item and fuel_per_item[item.name]
            local amount = units and amount_to_burn(fuel, limit, units, minimum)
            if amount and amount > 0 then
                turtle.select(slot)
                local accepted, reason = turtle.refuel(math.min(amount, item.count))
                changed = accepted or changed
                if not accepted then
                    rejection = string.format("Slot %d (%s): %s", slot, item.name, reason or "fuel rejected")
                end
                fuel, limit = tank(minimum)
                if not fuel or amount_to_burn(fuel, limit, piece_fuel, minimum) == 0 then break end
            end
        end
    end)
    turtle.select(original)
    return changed, not ok and failure or rejection
end

return refuel
