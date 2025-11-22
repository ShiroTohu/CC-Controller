require("controller/positioning")
require("controller/websocket")

-- Store original turtle functions that are to be overridden
local original_turtle = {
    forward = turtle.forward,
    back = turtle.back,
    turnLeft = turtle.turnLeft,
    turnRight = turtle.turnRight,
    up = turtle.up,
    down = turtle.down,
    dig = turtle.dig,
    place = turtle.place,
    inspect = turtle.inspect,
    inspectUp = turtle.inspectUp,
    inspectDown = turtle.inspectDown,
}

turtle.inspect = function()
    local has_block, data = original_turtle.inspect()
    if has_block then
        local position = get_position()
        delta = direction_delta[direction_index]
        send_block_data(data.name, position.x + delta.x, position.y + delta.y, position.z + delta.z, data.state.direction)
    end
    return has_block, data
end

turtle.inspectUp = function()
    local has_block, data = original_turtle.inspectUp()
    if has_block then
        local position = get_position()
        send_block_data(data.name, position.x, position.y + 1, position.z, data.state.direction)
    end
    return has_block, data
end

turtle.inspectDown = function()
    local has_block, data = original_turtle.inspectDown()
    if has_block then
        local position = get_position()
        send_block_data(data.name, position.x, position.y - 1, position.z, data.state.direction)
    end
    return has_block, data
end

turtle.inspectAll = function()
    turtle.inspect()
    turtle.inspectUp()
    turtle.inspectDown()
end

turtle.forward = function()
    local result = original_turtle.forward()
    if result then
        forward()
        turtle.inspectAll()
    end
    return result
end

turtle.back = function()
    local result = original_turtle.back()
    if result then
        back()
        turtle.inspectAll()
    end
    return result
end

turtle.down = function()
    local result = original_turtle.down()
    if result then
        down()
        turtle.inspectAll()
    end
    return result
end

turtle.up = function()
    local result = original_turtle.up()
    if result then
        up()
        turtle.inspectAll()
    end
    return result
end

turtle.turnRight = function()
    original_turtle.turnRight()
    turnRight()
end

turtle.turnLeft = function()
    original_turtle.turnLeft()
    turnLeft()
end