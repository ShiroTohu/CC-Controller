require("controller/positioning")

function setup_turtle()
    if fs.exists("position.json") then
        local file = fs.open("position.json", "r")
        local content = file.readAll()
        file.close()
        position = textutils.unserializeJSON(content)
        return
    end

    print("Enter x coordinate:")
    x = tonumber(io.read())
    print("Enter y coordinate:")
    y = tonumber(io.read())
    print("Enter z coordinate:")
    z = tonumber(io.read())
    print("Enter direction:")
    index = tonumber(io.read())
   
    local file = fs.open("position.json", "w")    

    file.write(textutils.serializeJSON({
        x = x,
        y = y,
        z = z,
        direction = index_to_direction(index),
    }))
    
    file.close()

    print("Turtle setup complete")
end

setup_turtle()