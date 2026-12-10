local geoscanner = {}
local maximum_radius = 16 -- Advanced Peripherals' default paid maximum.
local air = { ["minecraft:air"] = true, ["minecraft:cave_air"] = true, ["minecraft:void_air"] = true }

local function equipped_scanner()
    if not peripheral or not peripheral.getType or not peripheral.wrap then return nil end
    for _, side in ipairs({ "left", "right" }) do
        local kind = peripheral.getType(side)
        if kind == "geoScanner" or kind == "geo_scanner" then return peripheral.wrap(side) end
    end
end

function geoscanner.equipped()
    local ok, scanner = pcall(equipped_scanner)
    return ok and scanner ~= nil
end

local function operation(scanner)
    if type(scanner.scanBlocks) == "function" and type(scanner.getConfiguration) == "function" then
        local config = scanner.getConfiguration()
        local scan = config and config.operations and config.operations.scanBlocks
        if scan then return scanner.scanBlocks, scan.getCost, scan.getCooldown end
    end
    return scanner.scan, scanner.cost,
        scanner.getOperationCooldown and function() return scanner.getOperationCooldown("scanBlocks") end
end

local function cost_at(estimate, radius)
    if type(estimate) ~= "function" then return nil end
    local ok, cost = pcall(estimate, radius)
    if ok and type(cost) == "number" and cost >= 0 and cost < math.huge then return cost end
end

local function radius_for(estimate, cap, fuel, budget, minimum)
    if type(estimate) ~= "function" then return fuel == "unlimited" and cap or nil end
    local low, high, best = minimum, cap, nil
    while low <= high do
        local radius = math.floor((low + high) / 2)
        local cost = cost_at(estimate, radius)
        if cost and (fuel == "unlimited" or cost <= budget) then
            best, low = radius, radius + 1
        else
            high = radius - 1
        end
    end
    return best
end

local function offset(value, radius)
    return type(value) == "number" and value == math.floor(value) and math.abs(value) <= radius
end

local function voxel_index(dx, dy, dz, radius)
    local side = radius * 2 + 1
    return ((dx + radius) * side + dy + radius) * side + dz + radius
end

function geoscanner.clip(snapshot, coverage)
    local radius, center = snapshot.radius, snapshot.center
    if type(coverage) ~= "string" or #coverage ~= 2 * math.ceil((radius * 2 + 1) ^ 3 / 8) then
        return false
    end
    local bytes, rows = {}, {}
    for pair in coverage:gmatch("..") do
        local byte = tonumber(pair, 16)
        if not byte then return false end
        bytes[#bytes + 1] = byte
    end
    for _, row in ipairs(snapshot.rows) do
        local index = voxel_index(row.x - center.x, row.y - center.y, row.z - center.z, radius)
        local byte = bytes[math.floor(index / 8) + 1]
        if math.floor(byte / 2 ^ (index % 8)) % 2 == 1 then
            rows[#rows + 1] = row
        end
    end
    snapshot.rows = rows
    return true
end

function geoscanner.new(configured_radius, stationary)
    local cap = math.max(1, math.min(maximum_radius, math.floor(tonumber(configured_radius) or maximum_radius)))
    local last, next_attempt = nil, 0
    local cooling_until = 0
    return function(origin, fuel, budget, now, minimum, guard, fund, full)
        minimum = minimum or 1
        if not stationary and last and math.max(math.abs(origin.x - last.x), math.abs(origin.y - last.y),
            math.abs(origin.z - last.z)) < math.max(4, last.radius) then return nil end
        if minimum > cap then return nil, nil, "range" end
        if now < next_attempt then
            return nil, (stationary or cooling_until > now) and next_attempt - now or nil
        end
        next_attempt = now + 2000
        local ok, scanner = pcall(equipped_scanner)
        if not ok or not scanner then return nil, nil, "missing" end
        local readable, scan, estimate, cooldown = pcall(operation, scanner)
        if not readable or type(scan) ~= "function" then return nil, nil, "unsupported" end
        if type(cooldown) == "function" then
            local checked, remaining = pcall(cooldown)
            if checked and type(remaining) == "number" and remaining > 0 then
                cooling_until = now + remaining
                next_attempt = math.max(next_attempt, cooling_until)
                return nil, next_attempt - now
            end
        end
        local radius = radius_for(estimate, cap, fuel, budget, minimum)
        if fund and fuel ~= "unlimited" and (full or not radius) then
            -- A manual sweep can top up to the largest supported radius. Search
            -- only tops up if the existing fuel can't reach the selected area.
            local preferred = full and radius_for(estimate, cap, "unlimited", 0, minimum) or minimum
            local cost = preferred > (radius or 0) and cost_at(estimate, preferred)
            if cost and cost > 0 then
                local stopped = guard and guard()
                if stopped then return nil, nil, stopped end
                fuel, budget = fund(cost)
                radius = radius_for(estimate, cap, fuel, budget, minimum)
            end
        end
        if not radius then return nil, nil, "fuel" end
        local stopped = guard and guard()
        if stopped then return nil, nil, stopped end
        local scanned, blocks, reason = pcall(scan, radius)
        if not scanned or type(blocks) ~= "table" then
            local message = tostring(reason or blocks):lower()
            if message:find("cooldown", 1, true) then
                cooling_until = next_attempt
                return nil, next_attempt - now
            end
            if message:find("not enough fuel", 1, true) then return nil, nil, "fuel" end
            return nil, nil, "error"
        end

        -- The scanner iterates across the volume, starting at its far corner.
        -- Upload nearby blocks first in case the turtle moves before this scan drains.
        local by_distance, seen, occupancy = {}, {}, {}
        local complete, origin_found = true, false
        local side = radius * 2 + 1
        for index, block in ipairs(blocks) do
            if stationary and index > side ^ 3 then break end
            if type(block) ~= "table" or block.notOnShip
                or not offset(block.x, radius) or not offset(block.y, radius) or not offset(block.z, radius)
                or type(block.name) ~= "string" then
                complete = false
            elseif (stationary and not full) or not air[block.name] then
                local dx, dy, dz = block.x, block.y, block.z
                if dx == 0 and dy == 0 and dz == 0 then
                    origin_found = true -- Exclude the turtle's own cell from the obstacle mask.
                else
                    local voxel = voxel_index(dx, dy, dz, radius)
                    if not seen[voxel] then
                        seen[voxel] = true
                        if not stationary then
                            local byte = math.floor(voxel / 8) + 1
                            occupancy[byte] = (occupancy[byte] or 0) + 2 ^ (voxel % 8)
                        end
                        local x, y, z = origin.x + dx, origin.y + dy, origin.z + dz
                        if math.abs(x) <= 30000000 and math.abs(z) <= 30000000 and y >= -64 and y <= 320
                            and #block.name <= 100 and block.name:match("^[a-z0-9_.%-]+:[a-z0-9_./%-]+$") then
                            local distance = math.abs(dx) + math.abs(dy) + math.abs(dz)
                            local nearby = by_distance[distance] or {}
                            by_distance[distance] = nearby
                            nearby[#nearby + 1] = { x = x, y = y, z = z, name = block.name }
                        end
                    end
                end
            end
        end
        local rows = {}
        for distance = 1, 3 * radius do
            for _, row in ipairs(by_distance[distance] or {}) do rows[#rows + 1] = row end
        end
        local center = { x = origin.x, y = origin.y, z = origin.z }
        last = { x = center.x, y = center.y, z = center.z, radius = radius }
        cooling_until = next_attempt
        local snapshot = { center = center, radius = radius, rows = rows }
        if not stationary and complete and origin_found then
            local encoded = {}
            for i = 1, math.ceil(side ^ 3 / 8) do
                encoded[i] = string.format("%02x", occupancy[i] or 0)
            end
            snapshot.occupied = table.concat(encoded)
        end
        return snapshot
    end
end

return geoscanner
