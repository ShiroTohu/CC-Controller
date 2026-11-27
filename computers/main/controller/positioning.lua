-- Only position.json is written at runtime, preserving the old file format.
local positioning = {}
local directions = { "north", "east", "south", "west" }
local deltas = { { 0, -1 }, { 1, 0 }, { 0, 1 }, { -1, 0 } }
local position

local function integer(value)
    return type(value) == "number" and value == math.floor(value)
end

local function valid(value)
    return type(value) == "table" and integer(value.x) and integer(value.y)
        and integer(value.z) and integer(value.direction) and directions[value.direction] ~= nil
end

local function save()
    local file, reason = fs.open("position.json", "w")
    if not file then error("Cannot save position: " .. tostring(reason), 0) end
    file.write(textutils.serializeJSON(position))
    file.close()
end

function positioning.setup()
    if fs.exists("position.json") then
        local file = fs.open("position.json", "r")
        if file then
            local ok, value = pcall(textutils.unserializeJSON, file.readAll())
            file.close()
            if ok and valid(value) then position = value end
        end
    end
    if position then return end
    print("Set the turtle's current Minecraft coordinates.")
    local value = {}
    for _, axis in ipairs({ "x", "y", "z" }) do
        repeat
            write(axis:upper() .. ": ")
            value[axis] = tonumber(read())
        until integer(value[axis])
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
