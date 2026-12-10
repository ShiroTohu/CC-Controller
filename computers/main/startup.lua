-- Boot into a persistent dashboard, not the terrain scanner.
local controller = require("controller/turtle")
local observation = require("controller/block_observation")
local logger, network = controller.logger, controller.network
local updater = require("controller/update")
local equipment = require("controller/equipment")
local refuel = require("controller/refuel")
local busy, stopping, quitting = false, false, false
local program = "Idle"
local active_action, active_connection
local active_equipment
local active_stationary_scan
local active_terminal
local mine, active_mine
local build, active_build
local manual_sequence, active_manual = 0, nil
local manual = require("controller/manual").new({
    now = function() return os.epoch("utc") end,
    connection = network.connection_token,
    available = function() return not busy and not quitting and not mine.active() and not build.active() end,
    pose = controller.position.get,
    inspect = function()
        local p = controller.position.get()
        local deltas = {north={0,0,-1},east={1,0,0},south={0,0,1},west={-1,0,0}}
        local rows = {}
        for _, entry in ipairs({{"inspect",deltas[p.direction]}, {"inspectUp",{0,1,0}}, {"inspectDown",{0,-1,0}}}) do
            local found, block = turtle[entry[1]]()
            local d = entry[2]
            if p.y+d[2] >= -64 and p.y+d[2] <= 320 and math.abs(p.x+d[1]) <= 30000000 and math.abs(p.z+d[3]) <= 30000000 then
                rows[#rows+1] = observation.at(p.x+d[1], p.y+d[2], p.z+d[3], found, block)
            end
        end
        return rows
    end,
    correct = function(position)
        local success, reason = controller.position.correct(position)
        if success then
            network.position_changed()
            logger.warning("Position corrected manually; existing map observations were not relocated")
        end
        return success, reason
    end,
    execute = function(action)
        -- The worker outlives a socket receiver. A disconnect must not abandon
        -- an in-flight turtle API call before dead-reckoning records its result.
        manual_sequence = manual_sequence + 1
        local sequence = manual_sequence
        busy, program, active_action = true, "Manual " .. action, action
        active_connection, active_manual = network.connection_token(), sequence
        os.queueEvent("controller_action", action)
        while true do
            local _, completed, ok, success, reason = os.pullEvent("controller_manual_done")
            if completed == sequence then
                if not ok then error(success, 0) end
                return success, reason
            end
        end
    end,
})
network.set_manual_handler(manual.handle)

local function launch(action, connection, set_home, under_manual_control)
    if busy or quitting or (manual.active() and not under_manual_control) or mine.active() or build.active() then
        return false
    end
    if mine.reserved() and (action == "scan" or action == "equip" or action == "stationary_scan") then return false end
    if build.reserved() and (action == "scan" or action == "equip" or action == "stationary_scan" or action == "update") then return false end
    busy, stopping, active_action = true, false, action
    active_connection = connection
    os.queueEvent("controller_action", action, set_home)
    return true
end

mine = require("controller/mining").new({
    bot = turtle,
    position = controller.position,
    equipment = equipment,
    refuel = controller.refuel,
    now = function() return os.epoch("utc") end,
    connected = network.connection_token,
    available = function() return not busy and not quitting and not manual.active() and not (build and build.reserved()) end,
    dispatch = function(command)
        if active_mine then return end
        if busy or quitting or manual.active() or (build and build.reserved()) then
            mine.execute(command, network.connection_token(), false)
            return
        end
        busy, active_action, active_mine = true, "mine", command
        active_connection = network.connection_token()
        os.queueEvent("controller_action", "mine")
    end,
})
network.set_mining_handlers(mine.tick, mine.on_state)
build = require("controller/building").new({
    bot = turtle, position = controller.position, equipment = equipment,
    now = function() return os.epoch("utc") end,
    connected = network.connection_token,
    available = function() return not busy and not quitting and not manual.active() and not mine.reserved() end,
    dispatch = function(command)
        if active_build then return end
        if busy or quitting or manual.active() or mine.reserved() then
            build.execute(command, network.connection_token(), false)
            return
        end
        busy, active_action, active_build = true, "build", command
        active_connection = network.connection_token()
        os.queueEvent("controller_action", "build")
    end,
})
network.set_building_handlers(build.tick, build.on_state)

if shell and shell.run and window then
    local function terminal_ready()
        return not busy and not quitting and not manual.active() and not mine.reserved() and not build.reserved()
    end
    network.set_terminal_handler(function(command)
        if not terminal_ready() or not launch("terminal", network.connection_token()) then return false end
        active_terminal = command
        return true
    end, terminal_ready)
end

local stationary_scan = require("controller/stationary_scan").new({
    now = function() return os.epoch("utc") end,
    pose = controller.position.get,
    fuel = function() return turtle.getFuelLevel() end,
    refuel = controller.refuel,
}, (require("controller/config").planner or {}).geo_radius)
network.set_stationary_scan_handler(function(command)
    local under_manual_control = command.session_id ~= nil
    if under_manual_control and (command.full ~= true or not manual.owns(command.session_id)) then
        return { request_id = command.request_id, status = "expired" }
    end
    if not launch("stationary_scan", network.connection_token(), nil, under_manual_control) then
        return { request_id = command.request_id, status = "busy" }
    end
    active_stationary_scan = command
    while true do
        local _, request_id, result, snapshot = os.pullEvent("controller_stationary_scan_done")
        if request_id == command.request_id then return result, snapshot end
    end
end)

network.set_program_handler(function(action)
    if manual.active() then return "busy" end
    if quitting then return "busy" end
    if action == "update" then
        if busy or not network.connected() then return "busy" end
        return launch("update", network.connection_token()) and "accepted" or "busy"
    end
    if action == "pause" then
        if busy and active_action == "scan" then stopping = true; return "pausing" end
        return busy and "busy" or "idle"
    end
    if busy then return active_action == "scan" and not stopping and "already_running" or "busy" end
    if not network.connected() then return "busy" end
    return launch("scan", network.connection_token()) and "accepted" or "busy"
end, function()
    if manual.active() then return "manual" end
    if not busy then return "idle" end
    if active_action == "mine" or active_action == "build" or active_action == "stationary_scan" then return "idle" end
    if active_action == "scan" then return stopping and "pausing" or "exploring" end
    return "busy"
end, function(command)
    if not launch("equip", network.connection_token()) then return "busy" end
    active_equipment = command
    while true do
        local _, request_id, status = os.pullEvent("controller_equipment_done")
        if request_id == command.request_id then return status end
    end
end)

local movements = {
    [keys.w] = "forward", [keys.s] = "back", [keys.a] = "turnLeft",
    [keys.d] = "turnRight", [keys.space] = "up", [keys.leftShift] = "down",
}

local function dashboard()
    local timer = os.startTimer(0.25)
    local home_confirmation
    local fuel_check_at = 0
    while true do
        logger.draw(controller.position.get(), manual.active() and "Manual control" or program)
        if quitting and not busy then return end
        local event, value, held = os.pullEvent()
        if (event == "timer" and value == timer) or event == "turtle_inventory" then
            if event == "timer" then timer = os.startTimer(0.25) end
            local now = os.epoch("utc")
            if not busy and not quitting and not manual.active() and not mine.active() and not build.active()
                and now >= fuel_check_at then
                fuel_check_at = now + 1000
                if refuel.ready() then launch("refuel") end
            end
        elseif event == "mouse_scroll" then logger.scroll(-value * 3)
        elseif event == "key" then
            if value ~= keys.h or busy then home_confirmation = nil end
            if value == keys.pageUp then logger.scroll(8)
            elseif value == keys.pageDown then logger.scroll(-8)
            elseif value == keys["end"] then logger.offset = 0
            elseif value == keys.x then stopping = true; manual.clear(); mine.stop(); build.stop()
            elseif value == keys.q then stopping, quitting = true, true; manual.clear(); mine.stop(); build.stop()
            elseif value == keys.e and not busy and not held and not mine.reserved() and not build.reserved() then network.enroll()
            elseif value == keys.h and not busy and not held and network.connected() then
                local now = os.epoch("utc")
                local connection = network.connection_token()
                local pose = controller.position.get()
                local coords = string.format("%d, %d, %d", pose.x, pose.y, pose.z)
                if home_confirmation and now <= home_confirmation.expires
                    and connection == home_confirmation.connection and coords == home_confirmation.coords then
                    home_confirmation = nil
                    launch("scan", connection, true)
                else
                    home_confirmation = { expires = now + 10000, connection = connection, coords = coords }
                    logger.warning("Press H again within 10 seconds to explore with home at " .. coords .. ".")
                end
            elseif not busy and not held and (movements[value] or value == keys.r) then
                launch(movements[value] or "scan")
            end
        end
    end
end

local function worker()
    local run_terminal
    if shell and shell.run and window then run_terminal = require("controller/terminal").new(shell) end
    while true do
        local _, action, set_home = os.pullEvent("controller_action")
        program = action == "scan" and "World explorer" or action == "mine" and "Mine"
            or action == "stationary_scan" and "Geo Scanner" or action
        local ok, success, reason = pcall(function()
            if action == "update" then
                if active_connection ~= network.connection_token() then return false, "Update cancelled: connection changed" end
                logger.info("Installing controller update; rebooting after successful installation")
                local install, failure = loadfile("/update.lua", nil, _ENV)
                if not install then error(failure, 0) end
                if install() == true then os.reboot(); return true end
                logger.error("Controller update failed; existing state preserved; retry from the turtle")
            elseif action == "scan" then
                if active_connection and network.connection_token() ~= active_connection then
                    logger.warning("Remote start cancelled: connection changed before execution")
                    return
                end
                logger.info("Starting world explorer (X pauses safely)")
                -- CC's loadfile environment lacks the program-level require.
                -- Use this program's module loader, preserving the controller's
                -- shared positioning/network wrappers and cooperative cancellation.
                require("controller/server_exploration").run(function()
                    if active_connection ~= nil and network.connection_token() ~= active_connection then
                        return true, "Planner connection changed. Press R to resume."
                    end
                    return stopping
                end, nil, set_home)
            elseif action == "mine" then
                controller.set_mining(true)
                mine.execute(active_mine, active_connection, not quitting)
            elseif action == "build" then
                controller.set_mining(true)
                build.execute(active_build, active_connection, not quitting)
            elseif action == "refuel" then
                controller.refuel()
            elseif action == "equip" then
                if active_connection ~= network.connection_token()
                    or active_equipment.expires_at_ms <= os.epoch("utc") then return "expired" end
                return equipment.equip(active_equipment)
            elseif action == "terminal" then
                if active_connection ~= network.connection_token() or active_terminal.expires_at_ms <= os.epoch("utc") then
                    return { status = "expired" }
                end
                return run_terminal(active_terminal.command, function()
                    return stopping or quitting or active_connection ~= network.connection_token()
                end)
            elseif action == "stationary_scan" then
                local command = active_stationary_scan
                local function alive()
                    return not stopping and not quitting and not mine.reserved() and not build.reserved()
                        and active_connection == network.connection_token()
                end
                if command.session_id ~= nil and (not alive()
                    or not manual.renew(command.session_id, command.lease_expires_at_ms)) then
                    return { request_id = command.request_id, status = "expired" }
                end
                return stationary_scan(command, function()
                    return alive() and (command.session_id == nil or manual.owns(command.session_id))
                end)
            else
                if controller.refuel and (action == "forward" or action == "back"
                    or action == "up" or action == "down") then controller.refuel() end
                if quitting then return false, "Controller is stopping" end
                if active_manual and (active_connection ~= network.connection_token() or not manual.active()) then
                    return false, "Manual control expired before execution"
                end
                return turtle[action]()
            end
        end)
        if action == "mine" then controller.set_mining(false); active_mine = nil end
        if action == "build" then controller.set_mining(false); active_build = nil end
        if not ok and action ~= "terminal" then logger.error(success) end
        local completed = active_manual
        local completed_equipment = active_equipment
        local completed_scan = active_stationary_scan
        local completed_terminal, terminal_connection = active_terminal, active_connection
        busy, program, active_action, active_connection = false, "Idle", nil, nil
        active_manual, active_equipment, active_stationary_scan = nil, nil, nil
        active_terminal = nil
        if completed_terminal then
            network.terminal_result(completed_terminal, ok and success or { status = "error" }, terminal_connection)
            network.position_changed()
        end
        if completed then os.queueEvent("controller_manual_done", completed, ok, success, reason) end
        if completed_equipment then
            os.queueEvent("controller_equipment_done", completed_equipment.request_id, ok and success or "error")
        end
        if completed_scan then
            local id = completed_scan.request_id
            os.queueEvent("controller_stationary_scan_done", id,
                ok and success or { request_id = id, status = "error" }, ok and reason or nil)
        end
    end
end

logger.info("Controller ready; waiting for connection")
if not network.has_credentials() then network.enroll() end
local ok, failure = pcall(function() parallel.waitForAny(network.run, dashboard, worker, updater.run) end)
network.close()
if not ok then logger.error(failure) end
logger.draw(controller.position.get(), "Stopped")
