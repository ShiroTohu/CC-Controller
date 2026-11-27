-- Boot into a persistent dashboard, not the terrain scanner.
local controller = require("controller/turtle")
local logger, network = controller.logger, controller.network
local updater = require("controller/update")
local busy, stopping, quitting = false, false, false
local program = "Idle"

local movements = {
    [keys.w] = "forward", [keys.s] = "back", [keys.a] = "turnLeft",
    [keys.d] = "turnRight", [keys.space] = "up", [keys.leftShift] = "down",
}

local function dashboard()
    local timer = os.startTimer(0.25)
    while true do
        logger.draw(controller.position.get(), program)
        if quitting and not busy then return end
        local event, value, held = os.pullEvent()
        if event == "timer" and value == timer then timer = os.startTimer(0.25)
        elseif event == "mouse_scroll" then logger.scroll(-value * 3)
        elseif event == "key" then
            if value == keys.pageUp then logger.scroll(8)
            elseif value == keys.pageDown then logger.scroll(-8)
            elseif value == keys["end"] then logger.offset = 0
            elseif value == keys.x then stopping = true
            elseif value == keys.q then stopping, quitting = true, true
            elseif value == keys.e and not busy and not held then network.enroll()
            elseif not busy and not held and (movements[value] or value == keys.r) then
                busy, stopping = true, false
                os.queueEvent("controller_action", movements[value] or "scan")
            end
        end
    end
end

local function worker()
    while true do
        local _, action = os.pullEvent("controller_action")
        program = action == "scan" and "World explorer" or action
        local ok, failure = pcall(function()
            if action == "scan" then
                logger.info("Starting world explorer (X pauses safely)")
                -- CC's loadfile environment lacks the program-level require.
                -- Use this program's module loader, preserving the controller's
                -- shared positioning/network wrappers and cooperative cancellation.
                require("controller/server_exploration").run(function() return stopping end)
                logger.info("World explorer paused/finished (R resumes)")
            else
                turtle[action]()
            end
        end)
        if not ok then logger.error(failure) end
        busy, program = false, "Idle"
    end
end

logger.info("Controller ready; waiting for connection")
if not network.has_credentials() then network.enroll() end
local ok, failure = pcall(function() parallel.waitForAny(network.run, dashboard, worker, updater.run) end)
network.close()
if not ok then logger.error(failure) end
logger.draw(controller.position.get(), "Stopped")
