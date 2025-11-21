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

if not ws then
    term.setTextColor(colors.red)
    print("Failed to connect to websocket server, exiting")
    term.setTextColor(colors.white)
    return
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

get_direction_delta = function()
    local direction_deltas = {
        north = {x = 0, y = 0, z = -1},
        south = {x = 0, y = 0, z = 1},
        east = {x = 1, y = 0, z = 0},
        west = {x = -1, y = 0, z = 0},
        up = {x = 0, y = 1, z = 0},
        down = {x = 0, y = -1, z = 0},
    }
    return direction_deltas[get_position().direction]
end

function send_block_data(has_block, data, direction) 
    if has_block then
        ws.send(textutils.serializeJSON({
            message = "block",
            data = {
                name = data.name,
                x = get_position().x + get_direction_delta(direction).x,
                y = get_position().y + get_direction_delta(direction).y,
                z = get_position().z + get_direction_delta(direction).z,
                direction = (data.state and data.state.facing) or nil
            }
        }))
    end
end

function update_position(direction)
    -- Read current position BEFORE opening file for writing
    local current_pos = get_position()
    local delta = get_direction_delta()
    
    local file = fs.open("position.json", "w")
    file.write(textutils.serializeJSON({
        x = current_pos.x + delta.x,
        y = current_pos.y + delta.y,
        z = current_pos.z + delta.z,
        direction = current_pos.direction,
    }))
    file.close()
end

turtle.inspect = function()
    local has_block, data = original_turtle.inspect()
    send_block_data(has_block, data, get_position().direction)
    return result
end

turtle.inspectUp = function()
    local has_block, data = original_turtle.inspectUp()
    send_block_data(has_block, data, "up")
    return result
end

turtle.inspectDown = function()
    local has_block, data = original_turtle.inspectDown()
    send_block_data(has_block, data, "down")
    return result
end

turtle.inspectAll = function()
    turtle.inspect()
    turtle.inspectUp()
    turtle.inspectDown()
end

turtle.forward = function()
    local result = original_turtle.forward()
    if result then
        update_position(get_position().direction)
    end
    turtle.inspectAll()
    return result
end

turtle.back = function()
    local result = original_turtle.back()
    if result then
        update_position(get_position().direction)
    end
    turtle.inspectAll()
    return result
end

turtle.down = function()
    local result = original_turtle.down()
    if result then
        update_position("down")
    end
    turtle.inspectAll()
    return result
end

turtle.up = function()
    local result = original_turtle.up()
    if result then
        update_position("up")
    end
    turtle.inspectAll()
    return result
end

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

function scan_terrain()
    local length = 1

    while true do
        for i = 1, 2 do
            for j = 1, length do
                local scanned_block, _ = turtle.inspectDown()
                while scanned_block do
                    scanned_block, _ = turtle.inspectDown()
                    if scanned_block then
                        break 
                    else
                        turtle.down()
                    end
                end
                while not turtle.forward() do
                    turtle.up()
                end
            end
            turtle.turnRight()
        end
        length = length + 1
    end
end

setup_turtle()
scan_terrain()