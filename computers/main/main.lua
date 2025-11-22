require("controller/turtle")

function scan_terrain()
    local length = 1

    while true do
        for i = 1, 2 do
            for j = 1, length do
                local scanned_block, _ = turtle.inspectDown()
                while not scanned_block do
                    turtle.down()
                    scanned_block, _ = turtle.inspectDown()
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

scan_terrain()