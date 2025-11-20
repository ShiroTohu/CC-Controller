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

send_block_data = function(has_block, data, coordinate_delta) 
    if has_block then
        ws.send(textutils.serializeJSON({
            message = "block",
            name = data.name,
            x = position.x + coordinate_delta.x,
            y = position.y + coordinate_delta.y,
            z = position.z + coordinate_delta.z,
            direction = (data.state and data.state.facing) or nil
        }))
    end
end

-- Direction to coordinate delta mapping
local direction_deltas = {
    north = {x = 0, y = 0, z = -1},
    south = {x = 0, y = 0, z = 1},
    east = {x = 1, y = 0, z = 0},
    west = {x = -1, y = 0, z = 0},
}

turtle.inspect = function()
    local has_block, data = original_turtle.inspect()
    local delta = direction_deltas[position.direction]
    if not delta then
        error("Invalid direction: " .. tostring(position.direction))
    end
    send_block_data(has_block, data, delta)
    return has_block, data
end

turtle.inspectUp = function()
    local has_block, data = original_turtle.inspectUp()
    send_block_data(has_block, data, {x = 0, y = 1, z = 0})
    return has_block, data
end

turtle.inspectDown = function()
    local has_block, data = original_turtle.inspectDown()
    send_block_data(has_block, data, {x = 0, y = -1, z = 0})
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
    if result then
        turtle.inspectAll()
    end
    return result
end

turtle.back = function()
    local result = original_turtle.back()
    turtle.inspectAll()
    return result
end

position = {
    x = 0,
    y = 0,
    z = 0,
    direction = "north",
}

function setup_turtle()
    if fs.exists("position.lua") then
        position = textutils.unserialize(fs.read("position.lua"))
        return
    end

    print("Enter x coordinate:")
    x = io.read()
    print("Enter y coordinate:")
    y = io.read()
    print("Enter z coordinate:")
    z = io.read()
    print("Enter direction:")
    direction = io.read()
   
    local file = fs.open("position.lua", "w")    

    file.write(textutils.serializeJSON({
        x = x,
        y = y,
        z = z,
        direction = direction,
    }))
    
    file.close()

    print("Turtle setup complete")
end

setup_turtle()

id = os.getComputerID()
url = "ws://localhost:8000/computer/ws?id=" .. id

ws = http.websocket(url)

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


function scan_terrain()
    local length = 1

    while true do
        for i = 1, length do
            turtle.forward()
            
    end
end

while true do
    command = ws.receive()
    f = load(command)
    f()
end