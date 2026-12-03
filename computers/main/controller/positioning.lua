-- Only position.json is written at runtime, preserving the old file format.
local positioning = {}
local directions = { "north", "east", "south", "west" }
local deltas = { { 0, -1 }, { 1, 0 }, { 0, 1 }, { -1, 0 } }
local position
local correction_handler

local function integer(value)
    return type(value) == "number" and value == math.floor(value)
end

local function valid(value)
    return type(value) == "table" and integer(value.x) and integer(value.y)
        and integer(value.z) and integer(value.direction) and directions[value.direction] ~= nil
end

local function save(value)
    local file, reason = fs.open("position.json", "w")
    if not file then error("Cannot save position: " .. tostring(reason), 0) end
    file.write(textutils.serializeJSON(value or position))
    file.close()
end

function positioning.locate(quiet)
    if not peripheral or not peripheral.find or not gps or type(gps.locate) ~= 'function' then return nil end
    local ok, modem = pcall(peripheral.find, 'modem', function(_, candidate)
        return candidate.isWireless and candidate.isWireless()
    end)
    if not ok or not modem then return nil end
    if not quiet then print('Wireless modem found. Finding GPS position (up to 5 seconds)...') end
    local located, x, y, z = pcall(gps.locate, 5, false)
    if not located then return nil end
    local value = {}
    for axis, number in pairs({x=x or false, y=y or false, z=z or false}) do
        local limit = axis == 'y' and 2048 or 30000000
        if type(number) ~= 'number' or number ~= number or math.abs(number) > limit then return nil end
        local rounded = math.floor(number + 0.5)
        if math.abs(number - rounded) > 0.05 then return nil end
        value[axis] = rounded
    end
    return value
end

function positioning.setup(ender_location)
    if fs.exists("position.json") then
        local file = fs.open("position.json", "r")
        if file then
            local ok, value = pcall(textutils.unserializeJSON, file.readAll())
            file.close()
            if ok and valid(value) then position = value end
        end
    end
    if position then return positioning.check_gps(ender_location) end
    local value, attempted, warning
    if ender_location then value, attempted, warning = ender_location() end
    if warning then print(warning) end
    if not attempted then value = positioning.locate() end
    if value then
        print(string.format('GPS position: %d, %d, %d', value.x, value.y, value.z))
        print('Confirm facing below; GPS cannot determine direction.')
    else
        print("GPS unavailable. Set the turtle's current Minecraft coordinates.")
        value = {}
        for _, axis in ipairs({ "x", "y", "z" }) do
            local limit = axis == 'y' and 2048 or 30000000
            repeat
                write(axis:upper() .. ": ")
                value[axis] = tonumber(read())
            until integer(value[axis]) and math.abs(value[axis]) <= limit
        end
    end
    repeat
        write("Facing (north/east/south/west): ")
        local answer = read():lower()
        for index, direction in ipairs(directions) do
            if answer == direction then value.direction = index end
        end
    until value.direction
    position = value
    save()
end

function positioning.get()
    return { x = position.x, y = position.y, z = position.z,
        direction = directions[position.direction], facing = directions[position.direction] }
end

function positioning.on_correction(handler)
    correction_handler = handler
end

function positioning.correct(value)
    if type(value) ~= "table" or not integer(value.x) or not integer(value.y) or not integer(value.z)
        or math.abs(value.x) > 30000000 or math.abs(value.z) > 30000000 or math.abs(value.y) > 2048 then
        return false, "Invalid corrected coordinates"
    end
    local facing
    for index, direction in ipairs(directions) do if value.direction == direction then facing = index end end
    if not facing then return false, "Invalid corrected facing" end
    local corrected = { x=value.x, y=value.y, z=value.z, direction=facing }
    save(corrected)
    position = corrected
    if correction_handler then correction_handler() end
    return true
end

function positioning.check_gps(locate)
    if not locate then return end
    local fix, attempted, warning = locate()
    if not fix then
        return nil, nil, warning or (attempted and "Ender GPS found no fix; kept dead-reckoned coordinates" or nil)
    end
    local previous = positioning.get()
    if fix.x == previous.x and fix.y == previous.y and fix.z == previous.z then return end
    fix.direction = previous.direction
    local corrected, reason = positioning.correct(fix)
    if not corrected then return nil, nil, reason end
    return previous, positioning.get()
end

function positioning.move(action)
    local delta = deltas[position.direction]
    if action == "forward" or action == "back" then
        local sign = action == "forward" and 1 or -1
        position.x = position.x + delta[1] * sign
        position.z = position.z + delta[2] * sign
    elseif action == "up" then position.y = position.y + 1
    elseif action == "down" then position.y = position.y - 1
    elseif action == "turnRight" then position.direction = position.direction % 4 + 1
    elseif action == "turnLeft" then position.direction = (position.direction + 2) % 4 + 1
    end
    save()
end

return positioning
