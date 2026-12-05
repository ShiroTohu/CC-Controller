local planner = require("controller/pathfinding")
local explorer = {}
local headings = { north = 1, east = 2, south = 3, west = 4 }
local forward = { north = { 0, 0, -1 }, east = { 1, 0, 0 },
    south = { 0, 0, 1 }, west = { -1, 0, 0 } }

local function valid_point(point, ceiling)
    if type(point) ~= "table" then return false end
    for _, axis in ipairs({ "x", "y", "z" }) do
        if type(point[axis]) ~= "number" or point[axis] ~= math.floor(point[axis]) then return false end
    end
    return math.abs(point.x) <= 30000000 and math.abs(point.z) <= 30000000
        and point.y >= -64 and point.y <= (ceiling or 319)
end

function explorer.run(stopping, services)
    local controller = services or require("controller/turtle")
    local bot, position, network, logger = controller.turtle or turtle,
        controller.position, controller.network, controller.logger
    local config = controller.config or require("controller/config")
    local limits = config.exploration
    for _, key in ipairs({ "radius", "depth", "height", "max_cells", "max_steps", "fuel_reserve" }) do
        local value = limits and limits[key]
        if type(value) ~= "number" or value ~= math.floor(value) or value < 0 or value >= math.huge then
            error("Invalid exploration limit: " .. key, 0)
        end
    end
    if limits.max_cells < 8 or config.block_queue_limit < 16 then
        error("Exploration requires max_cells >= 8 and block_queue_limit >= 16", 0)
    end
    local store = controller.store or require("controller/exploration_store")
    local pause = controller.sleep or sleep
    local scope = network.identity()
    if not scope then logger.warning("Enroll the turtle before exploring"); return end
    local state = store.load()
    if state then
        if state.version ~= 1 or state.scope ~= scope or not valid_point(state.home)
            or type(state.cells) ~= "table" or type(state.scanned) ~= "table"
            or type(state.steps) ~= "number" or state.steps < 0 or state.steps >= math.huge
            or state.steps ~= math.floor(state.steps) then
            error("Invalid or different-device exploration checkpoint; archive exploration.json and .bak to start again", 0)
        end
    else
        state = { version = 1, scope = scope, home = position.get(), cells = {}, scanned = {}, steps = 0 }
    end
    local count = 0
    for key, kind in pairs(state.cells) do
        local point = type(key) == "string" and planner.point(key)
        if not point or not valid_point(point) or not planner.inside(point, state.home, limits)
            or type(kind) ~= "string" then error("Invalid exploration map or changed bounds; archive checkpoint first", 0) end
        count = count + 1
    end
    if count > limits.max_cells then error("Checkpoint exceeds configured exploration map limit", 0) end
    if not planner.inside(position.get(), state.home, limits) then
        logger.warning("Outside saved exploration bounds; return inside or archive the checkpoint")
        return
    end
    local avoid, limited_scan = {}, false
    local function checkpoint()
        state.pending = network.queued_blocks and network.queued_blocks() or {}
        store.save(state)
    end
    local function cooperate()
        if stopping() then return false end
        pause(0)
        return not stopping()
    end
    local function record(point, kind)
        if not planner.inside(point, state.home, limits) then return end
        local key = planner.key(point)
        if not state.cells[key] then
            if count >= limits.max_cells then state.returning, limited_scan = "map limit", true; return end
            count = count + 1
        end
        state.cells[key] = kind
        if kind ~= "air" then state.scanned[key] = nil end
    end
    local function wait_upload()
        local warned = false
        while network.pending_blocks() > config.block_queue_limit - 12 do
            if stopping() then return false end
            if not warned then logger.info("Waiting for map uploads (X pauses safely)"); warned = true end
            pause(0.25)
        end
        return not stopping()
    end
    local function inspect(action, delta)
        local found, data = bot[action]()
        local kind = found and data.name or "air"
        record(planner.neighbor(position.get(), delta), kind)
        return found
    end

    -- Replay the last checkpoint's bounded upload queue after a restart. Already
    -- delivered observations are idempotent; never replay another device's map.
    if state.pending ~= nil and type(state.pending) ~= "table" then error("Invalid pending map checkpoint", 0) end
    for index, block in ipairs(state.pending or {}) do
        if index > config.block_queue_limit or not valid_point(block, 320)
            or type(block.name) ~= "string" then error("Invalid pending map checkpoint", 0) end
        if network.block then
            if not wait_upload() then return end
            network.block(block.name, block.x, block.y, block.z, block.direction, block.state)
        end
    end
    local function scan()
        if not wait_upload() then return false end
        limited_scan = false
        inspect("inspectUp", { 0, 1, 0 }); inspect("inspectDown", { 0, -1, 0 })
        for _ = 1, 4 do
            if stopping() then return false end
            inspect("inspect", forward[position.get().direction])
            if not bot.turnRight() then error("Cannot turn while surveying", 0) end
        end
        state.scanned[planner.key(position.get())] = not limited_scan or nil
        return true
    end
    local function move(next_point)
        if not wait_upload() then return false end
        local here = position.get()
        local action, inspection, delta = "forward", "inspect", nil
        if next_point.y ~= here.y then
            local up = next_point.y > here.y
            action, inspection, delta = up and "up" or "down", up and "inspectUp" or "inspectDown",
                { 0, up and 1 or -1, 0 }
        else
            local heading = next_point.x > here.x and "east" or next_point.x < here.x and "west"
                or next_point.z > here.z and "south" or "north"
            while position.get().direction ~= heading do
                if stopping() then return false end
                local difference = (headings[heading] - headings[position.get().direction]) % 4
                if not bot[difference == 3 and "turnLeft" or "turnRight"]() then error("Cannot turn on route", 0) end
            end
            delta = forward[heading]
        end
        for attempt = 1, 3 do
            if stopping() then return false end
            if inspect(inspection, delta) then return false end -- Never dig trees, liquids, or other blocks.
            if bot[action]() then
                state.steps = state.steps + 1
                record(position.get(), "air")
                return true
            end
            if attempt < 3 then pause(0.5) end -- Entities may temporarily occupy apparently empty cells.
        end
        avoid[planner.key(here) .. ">" .. planner.key(next_point)] = true
        logger.warning("Route obstructed after 3 attempts; trying another route")
        return false
    end

    record(position.get(), "air")
    state.scanned[planner.key(position.get())] = nil -- Refresh local observations after a pause/reboot.
    checkpoint()
    logger.info("Exploring reachable air; no digging. X pauses, R resumes. Home: " .. planner.key(state.home))
    while not stopping() do
        local here = position.get()
        if not state.returning and not state.scanned[planner.key(here)] then
            if not scan() then break end
            checkpoint()
        end
        if stopping() then break end
        local home_path = planner.path(state.cells, here, state.home, avoid, cooperate)
        if not home_path then
            if not stopping() then logger.warning("No known safe route home; paused for intervention (R retries)") end
            break
        end
        local fuel = bot.getFuelLevel()
        if type(fuel) == "number" and fuel <= #home_path + limits.fuel_reserve + 2 then
            state.returning = "fuel reserve"
        end
        if state.steps >= limits.max_steps then state.returning = "step limit" end
        local route
        if not state.returning then
            for index, goal in ipairs(planner.frontiers(state, here)) do
                if stopping() then break end
                if index % 64 == 0 and not cooperate() then break end
                route = planner.path(state.cells, here, goal.point, avoid, cooperate)
                if route then break end
            end
            if not route and not stopping() then state.returning = "no reachable frontiers" end
        end
        if state.returning then
            if #home_path == 0 then
                logger.info("Home: " .. state.returning .. "; " .. state.steps .. " moves, " .. count .. " mapped cells")
                state.returning = nil
                break
            end
            if type(fuel) == "number" and fuel < #home_path then
                logger.warning("Insufficient fuel for known return path; paused without moving")
                break
            end
            route = home_path
        end
        if stopping() then break end
        if route and route[1] then move(route[1]) end
        checkpoint()
        if not cooperate() then break end
    end
    checkpoint()
end

return explorer
