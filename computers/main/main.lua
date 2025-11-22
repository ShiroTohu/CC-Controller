require("controller/turtle")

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