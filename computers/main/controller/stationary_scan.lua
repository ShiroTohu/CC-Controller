-- An authenticated Search sample or full manual sweep, without turtle movement.
local stationary = {}
local geoscanner = require("controller/geoscanner")
local max_radius = 16
local mask_side = 2 * max_radius + 1
local mask_length = 2 * math.ceil(mask_side ^ 3 / 8)

local function same(a, b)
    return type(b) == "table" and a.x == b.x and a.y == b.y and a.z == b.z and a.direction == b.direction
end

local function membership(selection)
    local mask = selection.mask
    if mask ~= nil then
        if selection.chunks ~= nil or selection.min_y ~= nil or selection.max_y ~= nil
            or type(mask) ~= "string" or #mask ~= mask_length or mask:find("[^%x]")
            or tonumber(mask:sub(-2), 16) > 1 then return end
        return function(row, snapshot)
            local center = snapshot.center
            local dx, dy, dz = row.x - center.x, row.y - center.y, row.z - center.z
            if math.max(math.abs(dx), math.abs(dy), math.abs(dz)) > snapshot.radius then return false end
            -- X varies fastest; byte bit 0 is the lowest index in the byte.
            local index = ((dy + max_radius) * mask_side + dz + max_radius) * mask_side + dx + max_radius
            local hex = 2 * math.floor(index / 8) + 1
            local byte = tonumber(mask:sub(hex, hex + 1), 16)
            return math.floor(byte / 2 ^ (index % 8)) % 2 == 1
        end
    end
    if type(selection.chunks) ~= "table" or type(selection.min_y) ~= "number"
        or type(selection.max_y) ~= "number" then return end
    local chunks = {}
    for _, chunk in ipairs(selection.chunks) do chunks[chunk.x .. "," .. chunk.z] = true end
    return function(row)
        local key = math.floor(row.x / 16) .. "," .. math.floor(row.z / 16)
        return chunks[key] and row.y >= selection.min_y and row.y <= selection.max_y
    end
end

local function subset(snapshot, contains, selection, maximum)
    local ores = {}
    for _, name in ipairs(selection.ore_types) do ores[name] = true end
    local matches, other = {}, {}
    -- Rows are nearest first within each priority.
    for _, row in ipairs(snapshot.rows) do
        if contains(row, snapshot) then
            local bucket = ores[row.name] and matches or other
            if #bucket < maximum then bucket[#bucket + 1] = row end
        end
    end
    for i = 1, math.min(#other, maximum - #matches) do matches[#matches + 1] = other[i] end
    return matches
end

function stationary.new(services, radius)
    local scan = geoscanner.new(radius, true)
    local results, order = {}, {}
    return function(command, alive)
        local id, now = command.request_id, services.now()
        local function rejection(status)
            return { request_id = id, status = status }
        end
        if type(command.expires_at_ms) ~= "number" or command.expires_at_ms <= now
            or command.expires_at_ms > now + 30000 then return rejection("expired") end
        if results[id] then return results[id] end
        local function finish(result)
            results[id] = result
            return result
        end
        -- Mark the command before invoking a native scanner API that can yield.
        results[id] = rejection("error")
        order[#order + 1] = id
        if #order > 32 then results[table.remove(order, 1)] = nil end
        local function check()
            if not alive() or services.now() >= command.expires_at_ms then return "expired" end
            if not same(services.pose(), command.expected) then return "stale" end
        end
        local stopped = check()
        if stopped then return finish(rejection(stopped)) end
        local fuel = services.fuel()
        if fuel ~= "unlimited" and (type(fuel) ~= "number" or fuel < 0) then
            return finish(rejection("fuel"))
        end
        local reserve = command.fuel_reserve
        local function budget_for(level)
            return type(level) == "number" and type(reserve) == "number" and math.max(0, level - reserve) or 0
        end
        local full = command.full == true
        local minimum, contains = 1, nil
        if not full then
            minimum = command.min_radius
            if type(minimum) ~= "number" or minimum < 1 or minimum > max_radius
                or type(command.max_rows) ~= "number" or command.max_rows < 1 or command.max_rows > 64
                or type(command.selection) ~= "table" or type(command.selection.ore_types) ~= "table" then
                return finish(rejection("error"))
            end
            contains = membership(command.selection)
            if not contains then return finish(rejection("error")) end
        end
        local fund
        if services.refuel and type(reserve) == "number" then
            fund = function(cost)
                services.refuel(reserve + cost)
                local level = services.fuel()
                return level, budget_for(level)
            end
        end
        local snapshot, wait, failure = scan(command.expected, fuel, budget_for(fuel), now, minimum, check, fund, full)
        stopped = check()
        if stopped then return finish(rejection(stopped)) end
        if not snapshot then
            local result = rejection(wait and "cooldown" or failure or "cooldown")
            if wait then result.cooldown_ms = math.ceil(math.min(3600000, wait)) end
            return finish(result)
        end
        local result = {
            request_id = id, status = "ok", pose = command.expected, radius = snapshot.radius,
        }
        if full then
            return finish(result), #snapshot.rows > 0 and snapshot or nil
        end
        local observations = subset(snapshot, contains, command.selection, command.max_rows)
        result.observations = #observations > 0 and observations or nil
        return finish(result)
    end
end

return stationary
