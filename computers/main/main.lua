-- Explicitly started with R on the dashboard. Never starts during boot.
local should_stop = ...
local function stopping()
    return type(should_stop) == "function" and should_stop()
end

local length = 1
while not stopping() do
    for _ = 1, 2 do
        for _ = 1, length do
            if stopping() then return end
            local scanned = turtle.inspectDown()
            while not scanned do
                if stopping() then return end
                local success, reason = turtle.down()
                if not success then error("Cannot descend: " .. tostring(reason), 0) end
                scanned = turtle.inspectDown()
            end
            if stopping() then return end
            while not turtle.forward() do
                if stopping() then return end
                local success, reason = turtle.up()
                if not success then error("Cannot move: " .. tostring(reason), 0) end
            end
        end
        if stopping() then return end
        local success, reason = turtle.turnRight()
        if not success then error("Cannot turn: " .. tostring(reason), 0) end
    end
    length = length + 1
end
