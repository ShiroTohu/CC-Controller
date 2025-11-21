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

id = os.getComputerID()
url = "ws://localhost:8000/computer/ws?id=" .. id

ws = http.websocket(url)

function setup_turtle()
    if fs.exists("position.json") then
        local file = fs.open("position.json", "r")
        local content = file.readAll()
        file.close()
        position = textutils.unserializeJSON(content)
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
   
    local file = fs.open("position.json", "w")    

    file.write(textutils.serializeJSON({
        x = x,
        y = y,
        z = z,
        direction = direction,
    }))
    
    file.close()

    print("Turtle setup complete")
end

function get_position()
    if fs.exists("position.json") then
        local file = fs.open("position.json", "r")
        local content = file.readAll()
        file.close()
        return textutils.unserializeJSON(content)
    end
    return nil
end

function register_turtle()
    ws.send(textutils.serializeJSON({
        message = "register",
        data = {
            id = os.getComputerID(),
            label = os.getComputerLabel() or "Unlabeled",
            type = "turtle",
        },
    }))
end

function send_block_data(has_block, data, coordinate_delta) 
    if has_block then
        ws.send(textutils.serializeJSON({
            message = "block",
            data = {
                name = data.name,
                x = get_position().x + coordinate_delta.x,
                y = get_position().y + coordinate_delta.y,
                z = get_position().z + coordinate_delta.z,
                direction = (data.state and data.state.facing) or nil
            }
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

turtle.down = function()
    local result = original_turtle.down()
    if result then
        turtle.inspectAll()
    end
    return result
end

turtle.up = function()
    local result = original_turtle.up()
    if result then
        turtle.inspectAll()
    end
    return result
end

setup_turtle()

function scan_terrain()
    local length = 1

    scanned_block = false
    while true do
        for i = 1, 2 do
            for j = 1, length do
                scanned_block, _ = turtle.inspectDown()
                if scanned_block then
                    while not turtle.forward() do
                        turtle.up()
                    end
                else
                    while not turtle.down() do
                        turtle.down()
                    end
                end
            end
            turtle.turnRight()
        end
        length = length + 1
    end
end

scan_terrain()