-- Thin executor: one command, up to six inspections and an optional Geo Scanner sweep.
local executor = {}
local geoscanner = require("controller/geoscanner")
local observation = require("controller/block_observation")
local directions = { "north", "east", "south", "west" }
local headings = { north = 1, east = 2, south = 3, west = 4 }
local deltas = { north = { 0, 0, -1 }, east = { 1, 0, 0 }, south = { 0, 0, 1 }, west = { -1, 0, 0 } }
local run_counter = 0

local function cell_key(x, y, z)
    return x .. "," .. y .. "," .. z
end

local function point(value)
    if type(value) ~= "table" then return false end
    for _, axis in ipairs({ "x", "y", "z" }) do
        if type(value[axis]) ~= "number" or value[axis] ~= math.floor(value[axis]) then return false end
    end
    return math.abs(value.x) <= 30000000 and math.abs(value.z) <= 30000000 and value.y >= -64 and value.y <= 319
end
local function same(a, b)
    return a.x == b.x and a.y == b.y and a.z == b.z and a.direction == b.direction
end

local function covers_neighbors(coverage, current)
    if not coverage then return false end
    local center, radius = coverage.center, coverage.radius
    return math.abs(current.x - center.x) < radius
        and math.abs(current.y - center.y) < radius and math.abs(current.z - center.z) < radius
end

local function planner_ended(response)
    return response and (response.status == "paused" or response.status == "completed")
end

function executor.run(stopping, services, set_home)
    local controller = services or require("controller/turtle")
    local bot, pose, network, logger = controller.turtle or turtle, controller.position, controller.network, controller.logger
    local config = controller.config or require("controller/config")
    local settings = config.planner or {}
    local timeout, retries = settings.request_timeout or 15, settings.retries or 3
    local pause = controller.sleep or sleep
    local epoch = controller.epoch or function() return os.epoch("utc") end
    local scope = network.identity()
    if not scope then logger.warning("Enroll the turtle before server exploration"); return end
    local run
    local sequence, last, pending, executed = 0, nil, nil, -1
    local scan, geo_coverage, geo_candidates
    local last_reason
    local function begin_run()
        run_counter = run_counter + 1
        run = tostring(os.getComputerID()) .. ":" .. tostring(epoch()) .. ":" .. run_counter
        sequence, last, pending, executed = 0, nil, nil, -1
        scan = geoscanner.new(settings.geo_radius)
        geo_coverage = nil
        geo_candidates = {}
    end
    local function alive() return not stopping() and network.connected() and network.identity() == scope end
    local function wait(seconds)
        local until_time = epoch() + seconds * 1000
        while epoch() < until_time do
            if stopping() then return false end
            pause(0.1)
        end
        return not stopping()
    end
    local function data(op)
        local current = pose.get()
        current.facing = nil
        return { op = op, run = run, sequence = sequence, pose = current, fuel = bot.getFuelLevel(), region_protocol = 1 }
    end
    local function request(body)
        local failures = 0
        while not stopping() do
            local response, failure = network.exploration(body)
            if response then
                if response.run ~= run or response.sequence ~= body.sequence then error("Stale/mismatched planner response; paused", 0) end
                last, sequence = response, response.sequence + 1
                if not planner_ended(response) and response.reason ~= last_reason then
                    -- The planner already sends this reason to the website logs.
                    logger.log("info", response.reason or response.status, true)
                    last_reason = response.reason
                end
                return response
            end
            failure = failure or {}
            if failure.status == 429 then
                logger.info("Planner/upload rate limited; waiting safely (X pauses)")
                if not wait(failure.retry_after or 2) then return nil end
            else
                failures = failures + 1
                if (failure.status and failure.status < 500) or failures >= retries then
                    error(failure.message or "Lost server connection; paused without another move", 0)
                end
                if not wait(2) then return nil end
            end
        end
    end
    local function face(heading)
        while pose.get().direction ~= heading do
            if not alive() then return false end
            local difference = (headings[heading] - headings[pose.get().direction]) % 4
            if not bot[difference == 3 and "turnLeft" or "turnRight"]() then error("Cannot turn on server route", 0) end
        end
        return true
    end
    local function survey(candidates, obstruction)
        local rows = obstruction and { obstruction } or {}
        local current = pose.get()
        local function inspect(action, delta, heading)
            local x, y, z = current.x + delta[1], current.y + delta[2], current.z + delta[3]
            if math.abs(x) > 30000000 or math.abs(z) > 30000000 or y < -64 or y > 320 then return true end
            if candidates and not candidates[cell_key(x, y, z)] then return true end
            if obstruction and x == obstruction.x and y == obstruction.y and z == obstruction.z then return true end
            if not alive() or (heading and not face(heading)) then return false end
            local found, block = bot[action]()
            rows[#rows + 1] = observation.at(x, y, z, found, block)
            return true
        end
        if not inspect("inspectUp", {0,1,0}) or not inspect("inspectDown", {0,-1,0}) then return false, rows end
        if candidates then
            for i = 0, 3 do
                local heading = directions[(headings[current.direction] - 1 + i) % 4 + 1]
                if not inspect("inspect", deltas[heading], heading) then return false, rows end
            end
            return face(current.direction), rows
        end
        for _ = 1, 4 do
            if not inspect("inspect", deltas[pose.get().direction]) or not alive() then return false, rows end
            if not bot.turnRight() then error("Cannot turn while surveying; paused", 0) end
        end
        return true, rows
    end
    local function sweep(command, current)
        if last.status ~= "running" or type(command.geo_fuel) ~= "number"
            or covers_neighbors(geo_coverage, current) or not alive() then return nil end
        -- Keep movement fuel for the route; direct inspections don't need a sweep.
        return scan(current, bot.getFuelLevel(), 0, epoch(), nil, function()
            if not alive() then return "stopped" end
        end)
    end
    local function execute(command)
        if command.id ~= last.sequence or command.id <= executed or not point(command.expected)
            or not same(command.expected, pose.get()) then error("Instruction does not match current pose/sequence; paused", 0) end
        if command.kind ~= "survey" and command.kind ~= "move" then error("Unsupported planner instruction; paused", 0) end
        local moved, obstruction = true, nil
        if command.kind == "move" then
            local current, target = pose.get(), command.target
            if not point(target) or math.abs(target.x-current.x) + math.abs(target.y-current.y) + math.abs(target.z-current.z) ~= 1 then
                error("Planner target must be one adjacent cell; paused", 0)
            end
            local action, inspect = "forward", "inspect"
            if target.y ~= current.y then
                action, inspect = target.y > current.y and "up" or "down", target.y > current.y and "inspectUp" or "inspectDown"
            else
                local heading = target.x > current.x and "east" or target.x < current.x and "west" or target.z > current.z and "south" or "north"
                if not face(heading) then return false, {} end
            end
            moved = false
            for attempt = 1, 3 do
                if not alive() then return false, {} end
                local fuel = bot.getFuelLevel()
                if fuel == 0 and controller.refuel then
                    controller.refuel()
                    if not alive() then return false, {}, false end
                    fuel = bot.getFuelLevel()
                end
                if type(fuel) == "number" and fuel < 1 then
                    error("No movement fuel left (0). Refuel, then press R.", 0)
                end
                local found, block = bot[inspect]()
                if found then
                    obstruction = observation.at(target.x, target.y, target.z, true, block)
                    break -- No digging or entry into inspected liquids/blocks.
                end
                if not alive() then return false, {} end
                local success, _, corrected = bot[action]()
                if corrected then return false, {}, true end
                if success then moved = true; break end
                if attempt < 3 and not wait(0.5) then return false, {} end
            end
            if not moved then logger.warning("Step obstructed; reporting to server for rerouting") end
        end
        -- The server chooses scoped inspections and explicitly authorizes sweeps.
        -- Pre-move inspection and fallback surveys work without a Geo Scanner.
        if command.scan_targets ~= nil then
            if type(command.scan_targets) ~= "table" then error("Invalid scoped scan targets", 0) end
            if not moved then
                return false, obstruction and { obstruction } or {}, false, nil
            end
            local candidates = {}
            local current = pose.get()
            for _, target in ipairs(command.scan_targets) do
                if not point(target) or math.abs(target.x-current.x) + math.abs(target.y-current.y)
                    + math.abs(target.z-current.z) ~= 1 then
                    error("Scoped scan target must be an immediate neighbor", 0)
                end
                candidates[cell_key(target.x, target.y, target.z)] = true
            end
            local scanned, rows = survey(candidates, obstruction)
            local snapshot
            if scanned and command.scoped_geo
                and (not network.geoscan_pending or not network.geoscan_pending()) then
                -- Finish uploading the previous scoped sweep before replacing it.
                snapshot = sweep(command, pose.get())
            end
            return scanned, rows, false, snapshot
        end
        local current = pose.get()
        local snapshot = moved and sweep(command, current)
        if command.geo_route and snapshot and snapshot.occupied then
            geo_coverage = { center = snapshot.center, radius = snapshot.radius }
            geo_candidates = {}
            for _, row in ipairs(snapshot.rows) do
                if observation.scan_candidate(row.name) then geo_candidates[cell_key(row.x, row.y, row.z)] = true end
            end
        end
        if snapshot and not snapshot.occupied then geo_coverage = nil end
        if command.geo_route and covers_neighbors(geo_coverage, current) and (command.kind == "move" or snapshot) then
            -- Inspect nearby stateful candidates without leaving the assigned route.
            local scanned, rows = survey(geo_candidates, obstruction)
            return moved and scanned, rows, false, snapshot
        end
        -- A separate survey command means the server needs observations now,
        -- even if an older scan still covers the position on the turtle.
        local scanned, rows = survey()
        return moved and scanned, rows, false, snapshot
    end
    local function work()
        local deadline = epoch() + timeout * 1000
        while not network.connected() do
            if stopping() then return end
            if epoch() >= deadline then error("Waiting for live connection timed out; press R after reconnect", 0) end
            pause(0.1)
        end
        network.set_server_exploration(true)
        begin_run()
        if controller.refuel then controller.refuel() end
        if not alive() then return end
        local start = data("start")
        if set_home then start.set_home = true end
        local response = request(start)
        if not response or response.status == "paused" then return end
        if response.needs_import then
            local store = controller.store or require("controller/exploration_store")
            local legacy = store.load()
            if legacy and (legacy.version ~= 1 or legacy.scope ~= scope or type(legacy.cells) ~= "table" or not point(legacy.home)) then
                error("Legacy checkpoint scope/format mismatch; preserved for manual recovery", 0)
            end
            local batch = {}
            if legacy then
                logger.info("Importing legacy air trail to server; checkpoint files are not changed")
                for key, kind in pairs(legacy.cells) do
                    if stopping() then return end
                    if kind == "air" then
                        local x,y,z = key:match("^(%-?%d+),(%-?%d+),(%-?%d+)$")
                        local cell = { x=tonumber(x),y=tonumber(y),z=tonumber(z),scanned=legacy.scanned and legacy.scanned[key] or false }
                        if not point(cell) then error("Invalid legacy air cell; checkpoint preserved", 0) end
                        batch[#batch + 1] = cell
                        if #batch == 128 then
                            local body = data("import"); body.visits, body.home = batch, legacy.home
                            response = request(body)
                            if not response or response.status == "paused" then return end
                            batch = {}
                        end
                    end
                end
            end
            local body = data("import")
            body.final, body.home = true, legacy and legacy.home or nil
            if #batch > 0 then body.visits = batch end
            response = request(body)
            legacy, batch = nil, nil -- No world map is retained during execution.
        end
        while response and response.command and alive() do
            local command = response.command
            local success, rows, corrected, snapshot = execute(command)
            if corrected then
                -- The old command's expected pose is no longer authoritative.
                -- Starting a new run preserves the job's home and surveyed cells.
                if not alive() then return end
                begin_run()
                if controller.refuel then controller.refuel() end
                if not alive() then return end
                response = request(data("start"))
            else
                executed = command.id
                pending = { command_id = executed, success = success }
                if #rows > 0 then pending.observations = rows end
                if command.geo_route and snapshot and (snapshot.occupied or command.scoped_geo) then
                    pending.geo = { radius = snapshot.radius, occupied = snapshot.occupied }
                end
                if not alive() then break end
                if controller.refuel then controller.refuel() end
                if not alive() then break end
                local body = data("step"); body.result = pending
                response = request(body)
                if response then
                    pending = nil
                    if snapshot and command.scoped_geo then
                        if geoscanner.clip(snapshot, response.geo_coverage) then
                            snapshot.command_id = executed
                            snapshot.occupied = nil
                        else
                            snapshot = nil
                        end
                    end
                    if snapshot and #snapshot.rows > 0 and network.queue_geoscan and alive() then
                        network.queue_geoscan(run, snapshot)
                        logger.info(string.format("Geo Scanner radius %d: %d blocks found",
                            snapshot.radius, #snapshot.rows))
                    end
                end
            end
        end
    end
    local ok, failure = pcall(work)
    local reason
    if not ok then
        reason = tostring(failure)
    elseif not planner_ended(last) then
        local stopped, stop_reason = stopping()
        if not network.connected() or network.identity() ~= scope then
            reason = "Lost the planner connection. Press R after reconnecting."
        elseif stopped then
            reason = stop_reason or "Stop requested. Press R to resume."
        end
    end
    if reason then
        if last then
            local body = data("pause"); body.result = pending
            pcall(network.exploration, body) -- No further movement even if this notification cannot be delivered.
        end
        logger.warning("Exploration stopped: " .. reason)
    elseif planner_ended(last) then
        logger.log(last.status == "paused" and "warning" or "info", last.reason or last.status, true)
    end
    network.set_server_exploration(false)
end

return executor
