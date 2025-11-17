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
    return has_block, data
end

turtle.inspectUp = function()
    local has_block, data = original_turtle.inspectUp()
    return has_block, data
end

turtle.inspectDown = function()
    local has_block, data = original_turtle.inspectDown()
    return has_block, data
end

turtle.inspectAll = function()
    turtle.inspect()
    turtle.inspectUp()
    turtle.inspectDown()
end

-- Override turtle functions
turtle.forward = function()
    local result = original_turtle.forward()
    turtle.inspectAll()
    return result
end

turtle.back = function()
    local result = original_turtle.back()
    turtle.inspectAll()
    return result
end

id = os.getComputerID()
url = "ws://localhost:8000/computer/ws?id=" .. id

ws = http.websocket(url)

position = {
    x = 0,
    y = 0,
    z = 0,
    direction = "north",
}

-- send register json to server
ws.send(textutils.serializeJSON({
    message = "register",
    data = {
        id = os.getComputerID(),
        label = os.getComputerLabel() or "Unlabeled",
        type = "turtle",
        x = position.x,
        y = position.y,
        z = position.z,
        direction = position.direction,
    },
}))


while true do
    command = ws.receive()
    f = load(command)
    f()
end