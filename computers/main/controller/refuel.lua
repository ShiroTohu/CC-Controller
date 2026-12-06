local refuel = {}
local key = "cc_controller.auto_refuel"
local coal_moves = 80
local coal = { ["minecraft:coal"] = true, ["minecraft:charcoal"] = true }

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

local function room(minimum)
    if not refuel.enabled() then return 0 end
    local fuel, limit = turtle.getFuelLevel(), turtle.getFuelLimit()
    if type(fuel) ~= "number" or type(limit) ~= "number" or limit <= fuel then return 0 end
    if minimum then
        -- A requested operation can justify using a partial piece near the cap.
        if minimum > limit or minimum <= fuel then return 0 end
        return math.ceil((minimum - fuel) / coal_moves)
    end
    -- Use a full piece's worth of room, except at zero on a server whose
    -- configured fuel limit is smaller than a single piece of coal.
    return math.max(fuel == 0 and 1 or 0, math.floor((limit - fuel) / coal_moves))
end

function refuel.ready()
    if room() == 0 then return false end
    for slot = 1, 16 do
        local item = turtle.getItemDetail(slot)
        if item and coal[item.name] then return true end
    end
    return false
end

-- Call only from the action worker, at a point where it owns the selected slot.
function refuel.fill(minimum)
    if room(minimum) == 0 then return false end
    local original = turtle.getSelectedSlot()
    local changed = false
    local ok, failure = pcall(function()
        for slot = 1, 16 do
            local amount = room(minimum)
            if amount == 0 then break end
            local item = turtle.getItemDetail(slot)
            if item and coal[item.name] then
                turtle.select(slot)
                changed = turtle.refuel(math.min(amount, item.count)) or changed
            end
        end
    end)
    turtle.select(original)
    return changed, not ok and failure or nil
end

return refuel
