-- Job-local provenance. Only positive dig deltas may leave the turtle.
-- Original supplies, NBT-distinct items, upgrades and all fuel are retained.
local inventory = {}

local function identity(item)
    return item.name .. ":" .. tostring(item.nbt or "")
end

function inventory.snapshot(bot)
    if not bot.getItemDetail then return nil end
    local totals = {}
    for slot = 1, 16 do
        local item = bot.getItemDetail(slot)
        if item then
            local key = identity(item)
            totals[key] = (totals[key] or 0) + item.count
        end
    end
    return totals
end

function inventory.credit(cargo, before, after)
    if not cargo or not before or not after then return end
    for key, count in pairs(after) do
        local gained = math.max(0, count - (before[key] or 0))
        cargo.mined[key] = (cargo.mined[key] or 0) + gained
    end
end

function inventory.unload(bot, cargo, side, alive, persist)
    if not cargo or type(cargo.baseline) ~= "table" or type(cargo.mined) ~= "table"
        or not bot.getItemDetail or not bot.getSelectedSlot or not bot.select
        or not bot.refuel or not peripheral or not peripheral.hasType or not peripheral.wrap then
        return "blocked", false, "Cannot verify deposit inventory or mined-item provenance"
    end
    -- Never use drop into an unverified block (which would eject into the world).
    local known, has_inventory = pcall(peripheral.hasType, side, "inventory")
    if not known or not has_inventory then
        return "blocked", false, "Deposit block is not a verifiable container"
    end
    local wrapped, container = pcall(peripheral.wrap, side)
    if not wrapped or not container or not container.list or not container.size then
        return "blocked", false, "Deposit container inventory cannot be verified"
    end
    local readable, contents = pcall(container.list)
    local sized, size = pcall(container.size)
    if not readable or type(contents) ~= "table" or not sized or type(size) ~= "number" then
        return "blocked", false, "Deposit container inventory cannot be verified"
    end
    local totals = inventory.snapshot(bot)
    local selected = bot.getSelectedSlot()
    for slot = 1, 16 do
        local item = bot.getItemDetail(slot)
        if item then
            local key = identity(item)
            local amount = math.min(item.count, cargo.mined[key] or 0,
                math.max(0, (totals[key] or 0) - (cargo.baseline[key] or 0)))
            if amount > 0 and not item.name:find("pickaxe", 1, true)
                and not item.name:find("chunk_loader", 1, true) then
                bot.select(slot)
                local fuel = bot.refuel(0)
                bot.select(selected)
                if not fuel then
                    if not alive() then return "stopped", false end
                    -- Debit durably BEFORE the irreversible native call. A crash
                    -- may strand cargo, but can never permit a duplicate drop.
                    cargo.mined[key] = cargo.mined[key] - amount
                    if not persist() then return "stopped", false end
                    if not alive() then
                        return "blocked", false, "Deposit interrupted before transfer; inspect inventory"
                    end
                    bot.select(slot)
                    local drop = side == "top" and bot.dropUp or side == "bottom" and bot.dropDown or bot.drop
                    local ok, failure = pcall(drop, amount)
                    local remaining = bot.getItemCount(slot)
                    bot.select(selected)
                    if not ok then error(failure, 0) end
                    local moved = item.count - remaining
                    if moved < 0 or moved > amount then
                        return "blocked", false, "Deposit transfer could not be verified"
                    end
                    cargo.mined[key] = cargo.mined[key] + amount - moved
                    if moved < amount then
                        return "blocked", false, "Deposit container full or refused mined resources"
                    end
                    return "ok", false
                end
            end
        end
    end
    return "ok", true
end

return inventory
