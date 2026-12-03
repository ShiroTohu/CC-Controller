-- One authenticated Search request; no movement, equipment swap or inferred air.
local stationary = {}
local geoscanner = require("controller/geoscanner")

local function same(a, b)
    return type(b) == "table" and a.x == b.x and a.y == b.y and a.z == b.z and a.direction == b.direction
end

local function membership(selection)
    if type(selection.runs) == "table" then
        if selection.chunks ~= nil or selection.min_y ~= nil or selection.max_y ~= nil then return end
        local intervals = {}
        for _, run in ipairs(selection.runs) do
            local key = run.y .. "," .. run.z
            local line = intervals[key] or {}
            line[#line + 1] = run
            intervals[key] = line
        end
        return function(row)
            local line = intervals[row.y .. "," .. row.z]
            if not line then return false end
            for _, run in ipairs(line) do
                if row.x < run.min_x then return false end
                if row.x <= run.max_x then return true end
            end
            return false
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

local function subset(rows, contains, selection, maximum)
    local ores = {}
    for _, name in ipairs(selection.ore_types) do ores[name] = true end
    local matches, other = {}, {}
    -- Rows are nearest first within each priority.
    for _, row in ipairs(rows) do
        if contains(row) then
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
        local budget = type(fuel) == "number" and type(reserve) == "number" and math.max(0, fuel - reserve) or 0
        if type(command.min_radius) ~= "number" or command.min_radius < 1 or command.min_radius > 16
            or type(command.max_rows) ~= "number" or command.max_rows < 1 or command.max_rows > 64
            or type(command.selection) ~= "table" or type(command.selection.ore_types) ~= "table" then
            return finish(rejection("error"))
        end
        local contains = membership(command.selection)
        if not contains then return finish(rejection("error")) end
        local snapshot, wait, failure = scan(command.expected, fuel, budget, now, command.min_radius, check)
        stopped = check()
        if stopped then return finish(rejection(stopped)) end
        if not snapshot then
            local result = rejection(wait and "cooldown" or failure or "cooldown")
            if wait then result.cooldown_ms = math.ceil(math.min(3600000, wait)) end
            return finish(result)
        end
        local observations = subset(snapshot.rows, contains, command.selection, command.max_rows)
        return finish({
            request_id = id, status = "ok", pose = command.expected, radius = snapshot.radius,
            observations = #observations > 0 and observations or nil,
        })
    end
end

return stationary
