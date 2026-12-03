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

local function operation(scanner)
    if type(scanner.scanBlocks) == "function" and type(scanner.getConfiguration) == "function" then
        local config = scanner.getConfiguration()
        local scan = config and config.operations and config.operations.scanBlocks
        if scan then return scanner.scanBlocks, scan.getCost, scan.getCooldown end
    end
    return scanner.scan, scanner.cost,
        scanner.getOperationCooldown and function() return scanner.getOperationCooldown("scanBlocks") end
end

local function radius_for(estimate, cap, fuel, budget)
    if type(estimate) ~= "function" then return fuel == "unlimited" and cap or nil end
    local low, high, best = 1, cap, nil
    while low <= high do
        local radius = math.floor((low + high) / 2)
        local ok, cost = pcall(estimate, radius)
        if ok and type(cost) == "number" and cost >= 0
            and (fuel == "unlimited" or cost <= budget) then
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

function geoscanner.new(configured_radius)
    local cap = math.max(1, math.min(maximum_radius, math.floor(tonumber(configured_radius) or maximum_radius)))
    local last, next_attempt = nil, 0
    return function(origin, fuel, budget, now)
        if now < next_attempt then return nil end
        if last and math.max(math.abs(origin.x - last.x), math.abs(origin.y - last.y),
            math.abs(origin.z - last.z)) < math.max(4, last.radius) then return nil end
        next_attempt = now + 2000
        local ok, scanner = pcall(equipped_scanner)
        if not ok or not scanner then return nil end
        local readable, scan, estimate, cooldown = pcall(operation, scanner)
        if not readable or type(scan) ~= "function" then return nil end
        if type(cooldown) == "function" then
            local checked, remaining = pcall(cooldown)
            if checked and type(remaining) == "number" and remaining > 0 then
                next_attempt = math.max(next_attempt, now + remaining)
                return nil
            end
        end
        local radius = radius_for(estimate, cap, fuel, budget)
        if not radius then return nil end
        local scanned, blocks = pcall(scan, radius)
        if not scanned or type(blocks) ~= "table" then return nil end

        -- The scanner iterates across the volume, starting at its far corner.
        -- Upload nearby blocks first in case the turtle moves before this scan drains.
        local by_distance, seen = {}, {}
        for _, block in ipairs(blocks) do
            if type(block) == "table" and offset(block.x, radius) and offset(block.y, radius)
                and offset(block.z, radius) and (block.x ~= 0 or block.y ~= 0 or block.z ~= 0)
                and type(block.name) == "string" and #block.name <= 100
                and block.name:match("^[a-z0-9_.%-]+:[a-z0-9_./%-]+$") and not air[block.name] then
                local x, y, z = origin.x + block.x, origin.y + block.y, origin.z + block.z
                local key = x .. "," .. y .. "," .. z
                if not seen[key] and math.abs(x) <= 30000000 and math.abs(z) <= 30000000
                    and y >= -64 and y <= 320 then
                    seen[key] = true
                    local distance = math.abs(block.x) + math.abs(block.y) + math.abs(block.z)
                    local nearby = by_distance[distance] or {}
                    by_distance[distance] = nearby
                    nearby[#nearby + 1] = { x = x, y = y, z = z, name = block.name }
                end
            end
        end
        local rows = {}
        for distance = 1, 3 * radius do
            for _, row in ipairs(by_distance[distance] or {}) do rows[#rows + 1] = row end
        end
        local center = { x = origin.x, y = origin.y, z = origin.z }
        last = { x = center.x, y = center.y, z = center.z, radius = radius }
        return { center = center, radius = radius, rows = rows }
    end
end

return geoscanner
