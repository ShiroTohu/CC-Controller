id = os.getComputerID()
url = "ws://localhost:8000/computer/ws?id=" .. id

ws = http.websocket(url)

if not ws then
    term.setTextColor(colors.red)
    print("Failed to connect to websocket server, exiting")
    term.setTextColor(colors.white)
    return
end

function send_block_data(name, x, y, z, direction) 
    ws.send(textutils.serializeJSON({
        message = "block",
        data = {
            name = name,
            x = x,
            y = y,
            z = z,
            direction = direction
        }
    }))
end

function register_computer()
    position = get_position()
    ws.send(textutils.serializeJSON({
        message = "register",
        data = {
            id = os.getComputerID(),
            x = position.x,
            y = position.y,
            z = position.z,
            name = os.getComputerLabel(),
            direction = index_to_direction(position.direction)
        }
    }))
end
