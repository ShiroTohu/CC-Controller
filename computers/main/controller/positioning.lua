function get_position()
    if fs.exists("position.json") then
        local file = fs.open("position.json", "r")
        local content = file.readAll()
        file.close()
        return textutils.unserializeJSON(content)
    end
    return nil
end

directions = {"north", "east", "south", "west"}
direction_index = get_position().direction
direction_delta = {
    {x = 0, y = 0, z = -1},
    {x = 1, y = 0, z = 0},
    {x = 0, y = 0, z = 1},
    {x = -1, y = 0, z = 0},
}

function index_to_direction(index)
    -- Lua uses 1-based indexing, so we need to adjust the modulo
    index = ((index - 1) % #directions) + 1
    return directions[index]
end

function direction_to_index(direction)
    -- Find the index of the direction in the table (1-based)
    for i = 1, #directions do
        if directions[i] == direction then
            return i
        end
    end
    return 1 -- Default to north if not found
end

function set_position(x, y, z, direction)
    local file = fs.open("position.json", "w") 

    file.write(textutils.serializeJSON({
        x = x,
        y = y,
        z = z,
        direction = direction,
    }))
    file.close()
end


function turnRight()
    -- Increment and wrap around (1-based indexing)
    direction_index = (direction_index % #directions) + 1
    position = get_position()
    set_position(position.x, position.y, position.z, directions[direction_index])
end

function turnLeft()
    -- Decrement and wrap around (1-based indexing)
    direction_index = direction_index - 1
    if direction_index < 1 then
        direction_index = #directions
    end
    position = get_position()
    set_position(position.x, position.y, position.z, directions[direction_index])
end

function forward() 
    position = get_position()
    delta = direction_delta[direction_index]
    set_position(position.x + delta.x, position.y + delta.y, position.z + delta.z, position.direction)
end

function back()
    position = get_position()
    delta = direction_delta[direction_index]
    set_position(position.x - delta.x, position.y - delta.y, position.z - delta.z, position.direction)
end

function down()
    position = get_position()
    delta = direction_delta[direction_index]
    set_position(position.x, position.y - 1, position.z, position.direction)
end

function up()
    position = get_position()
    delta = direction_delta[direction_index]
    set_position(position.x, position.y + 1, position.z, position.direction)
end