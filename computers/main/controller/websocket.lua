local config = require("controller/config")
local logger = require("controller/logger")
local positioning = require("controller/positioning")
local filesystem = require("controller/filesystem")
local equipment = require("controller/equipment")
local refuel = require("controller/refuel")
local geoscanner = require("controller/geoscanner")
local network = { enrollment_required = false }
local socket, credentials
local loaded = false
local dirty, registered = true, false
local turn_duration_ms
local blocks = {}
local observations, observation_count = {}, 0
local geo_scan
local geo_retry_at = 0
local server_exploration = false
local program_handler, program_status, equip_handler
local manual_handler
local mine_tick, mine_state
local build_tick, build_state
local stationary_scan_handler
local terminal_handler, terminal_ready
local program_results, program_order = {}, {}
local terminal_requests, terminal_order = {}, {}
local connection_generation = 0
function network.connection_token() return registered and connection_generation or nil end

function network.set_program_handler(handler, status, equip)
    program_handler, program_status, equip_handler = handler, status, equip
end
function network.set_manual_handler(handler) manual_handler = handler end
function network.set_mining_handlers(tick, state) mine_tick, mine_state = tick, state end
function network.set_building_handlers(tick, state) build_tick, build_state = tick, state end
function network.set_stationary_scan_handler(handler) stationary_scan_handler = handler end
function network.set_terminal_handler(handler, ready)
    terminal_handler, terminal_ready = handler, ready
end

function network.connected() return registered and not network.enrollment_required end
function network.set_server_exploration(active)
    server_exploration = active
    if active then observations, observation_count = {}, 0 end
end

local function diagnostic(value)
    local message = tostring(value):gsub("[%c]", " ")
    if credentials and credentials.credential then
        local secret = credentials.credential:gsub("([^%w])", "%%%1")
        message = message:gsub(secret, "<redacted>")
    end
    return message:sub(1, 180)
end

local function planner_request(request, suffix)
    if not network.has_credentials() then return nil, { status = 401, message = "Enrollment required" } end
    local ok, response, connection_error, failure = pcall(http.post, {
        url = config.server_url:gsub("/$", "") .. "/api/v1/device/exploration" .. suffix,
        body = textutils.serializeJSON(request),
        headers = { ["Content-Type"] = "application/json", Authorization = "Bearer " .. credentials.credential },
        timeout = (config.planner or {}).request_timeout or 15,
    })
    if not ok then return nil, { message = "Cannot contact exploration server: " .. diagnostic(response) } end
    response = response or failure
    if not response then return nil, { message = "Exploration server unavailable: " .. diagnostic(connection_error or "No response") } end
    local status, headers, raw
    local readable, read_error = pcall(function()
        status = response.getResponseCode()
        headers = response.getResponseHeaders and response.getResponseHeaders() or {}
        raw = response.readAll()
    end)
    pcall(response.close)
    if not readable then
        return nil, { status = status, message = "Cannot read exploration server response: " .. diagnostic(read_error) }
    end
    if type(raw) ~= "string" and type(raw) ~= "table" then
        return nil, { status = status, message = "Invalid acknowledgement (empty response)" }
    end
    if #raw > 16384 then return nil, { status = status, message = "Oversized planner response" } end
    local decoded, value = pcall(textutils.unserializeJSON, raw)
    if status == 200 and decoded and type(value) == "table" then return value end
    if status == 401 then network.enrollment_required = true; network.close() end
    local message = decoded and type(value) == "table"
        and ((type(value.error) == "table" and value.error.message) or value.detail)
    return nil, { status = status, message = type(message) == "string" and diagnostic(message)
            or (status == 200 and "Invalid acknowledgement" or "Server rejected the request"),
        retry_after = math.max(1, math.min(3600, tonumber(headers["Retry-After"] or headers["retry-after"]) or 2)) }
end

function network.exploration(request)
    local response, failure = planner_request(request, "")
    if response and request.op == "start" and geo_scan and geo_scan.run ~= request.run then
        geo_scan = nil
        logger.info("Geo Scanner upload cancelled: new exploration run; previous planner progress is retained")
    end
    return response, failure
end

function network.queue_geoscan(run, snapshot, manual)
    snapshot.run, snapshot.scope = run, network.identity()
    snapshot.connection = manual and network.connection_token() or nil
    snapshot.manual = manual
    snapshot.next, snapshot.failures = 1, 0
    geo_scan = snapshot
end

function network.geoscan_pending()
    return geo_scan ~= nil
end

local function upload_geoscans()
    local batch_size = 64
    while true do
        sleep(0.25)
        local scan, now = geo_scan, os.epoch("utc")
        if registered and scan and now >= geo_retry_at then
            if scan.scope ~= network.identity()
                or (scan.connection and scan.connection ~= network.connection_token()) then
                geo_scan = nil
            else
                local batch = {}
                for index = scan.next, math.min(#scan.rows, scan.next + batch_size - 1) do
                    batch[#batch + 1] = scan.rows[index]
                end
                local response, failure = planner_request({
                    run = scan.run, center = scan.center, radius = scan.radius,
                    command_id = scan.command_id, observations = batch,
                }, scan.manual and "/manual-scan" or "/scan")
                if failure and failure.status == 429 and scan.scope == network.identity() then
                    local retry_after = math.max(1, math.min(3600, tonumber(failure.retry_after) or 2))
                    geo_retry_at = os.epoch("utc") + retry_after * 1000
                    logger.info("Geo Scanner upload waiting: HTTP 429; retry in " .. retry_after
                        .. "s (background details only, not a planner pause)")
                end
                -- Movement, a pose correction or re-enrollment can replace the snapshot during the RPC.
                if geo_scan == scan then
                    local accepted = response and response.accepted
                    if type(accepted) == "number" and accepted % 1 == 0 and accepted >= 1 and accepted <= #batch then
                        if accepted < #batch then batch_size = accepted end
                        scan.next, scan.failures = scan.next + accepted, 0
                        if scan.next > #scan.rows then geo_scan = nil end
                    elseif not failure or failure.status ~= 429 then
                        scan.failures = scan.failures + 1
                        local status = failure and failure.status or (response and 200)
                        local reason = (status and "HTTP " .. status .. ": " or "")
                            .. (failure and failure.message or "Invalid acknowledgement (expected an accepted row count)")
                        local rejected = status and status >= 300 and status < 500
                        local superseded = status == 409 and failure.message
                            and (failure.message:find("no longer belongs to this exploration run", 1, true)
                                or failure.message:find("superseded", 1, true))
                        if superseded then
                            logger.info("Geo Scanner upload cancelled: " .. reason .. " (superseded/new run; not a planner pause)")
                            geo_scan = nil
                        elseif rejected or scan.failures >= 3 then
                            logger.warning("Geo Scanner upload stopped: " .. reason
                                .. "; background details only, committed planner coverage is unchanged")
                            geo_scan = nil
                        else
                            geo_retry_at = os.epoch("utc") + 2000
                            logger.info("Geo Scanner upload retry " .. scan.failures .. "/3: " .. reason
                                .. "; waiting 2s (background details only)")
                        end
                    end
                end
            end
        end
    end
end

function network.pending_blocks() return #blocks end
function network.queued_blocks()
    local queued = {}
    for _, block in ipairs(blocks) do
        queued[#queued + 1] = { name = block.name, x = block.x, y = block.y,
            z = block.z, direction = block.direction }
    end
    return queued
end
function network.identity()
    if not network.has_credentials() then return nil end
    return credentials.server_url .. ":" .. credentials.device_id
end

function network.has_credentials()
    if not loaded then
        loaded = true
        if fs.exists("credentials.json") then
            local file = fs.open("credentials.json", "r")
            if file then
                local ok, value = pcall(textutils.unserializeJSON, file.readAll())
                file.close()
                if ok and type(value) == "table" and type(value.credential) == "string"
                    and type(value.device_id) == "number" and value.server_url == config.server_url then
                    credentials = value
                end
            end
        end
    end
    return credentials ~= nil and not network.enrollment_required
end

function network.close()
    if socket then pcall(socket.close) end
    socket, registered = nil, false
    logger.status = network.enrollment_required and "Enrollment required (E)" or "Offline"
end

function network.enroll()
    network.enrollment_required = true
    credentials, loaded = nil, true
    network.close()
    logger.draw(positioning.get(), "Enrollment required")
    local _, height = term.getSize()
    term.setCursorPos(1, height - 1)
    term.clearLine()
    term.setTextColor(colors.white)
    term.write("Paste website enrollment key, then Enter:")
    term.setCursorPos(1, height)
    term.clearLine()
    local key = read("*")
    local data = positioning.get()
    data.facing = nil
    data.key, data.minecraft_id = key, os.getComputerID()
    local ok, response = pcall(http.post, config.server_url:gsub("/$", "") .. "/api/v1/auth/device/enroll",
        textutils.serializeJSON(data), { ["Content-Type"] = "application/json" })
    key, data.key = nil, nil
    if not ok or not response then
        logger.log("error", "Enrollment failed; key may be expired, used, or rate-limited. Press E to retry.", true)
        return false
    end
    local decoded, value = pcall(textutils.unserializeJSON, response.readAll())
    response.close()
    if not decoded or type(value) ~= "table" or type(value.credential) ~= "string"
        or type(value.device_id) ~= "number" then
        logger.log("error", "Invalid enrollment response. Press E to retry.", true)
        return false
    end
    value.server_url = config.server_url
    local file = fs.open("credentials.json", "w")
    if not file then
        logger.log("error", "Cannot save credentials.json; fix storage before re-enrolling.", true)
        return false
    end
    file.write(textutils.serializeJSON(value))
    file.close()
    credentials, network.enrollment_required, dirty = value, false, true
    blocks, observations, observation_count, geo_scan = {}, {}, 0, nil
    geo_retry_at = 0
    logger.info("Turtle linked successfully")
    return true
end

function network.position_changed(action, duration)
    dirty = true
    if action == "turnLeft" or action == "turnRight" then turn_duration_ms = duration end
end

function network.position_corrected()
    blocks, observations, observation_count, geo_scan = {}, {}, 0, nil
    network.position_changed()
end

local function telemetry_position()
    local position = positioning.get()
    position.facing = nil
    position.turn_duration_ms = turn_duration_ms
    if turtle and turtle.getFuelLevel then position.fuel = turtle.getFuelLevel() end
    position.auto_refuel = refuel.enabled()
    position.game_time = os.time("ingame")
    if program_status then position.program_status = program_status() end
    if terminal_ready then position.terminal_ready = terminal_ready() end
    position.update_available = logger.update_available
    return position
end

local function inventory_snapshot()
    if not turtle or not turtle.getItemDetail then return nil end
    local inventory = {}
    for slot = 1, 16 do
        local item = turtle.getItemDetail(slot)
        if item then inventory[tostring(slot)] = { name = item.name, count = item.count } end
    end
    return inventory
end

local function equipped_snapshot()
    if not turtle or not turtle.getEquippedLeft or not turtle.getEquippedRight then return nil end
    local left, right = turtle.getEquippedLeft(), turtle.getEquippedRight()
    return { left = left and left.name, right = right and right.name }
end

function network.block(name, x, y, z, direction, state)
    if server_exploration then return end -- The planner report carries the six observations durably.
    if y < -64 or y > 320 then return end
    local key, value = x .. "," .. y .. "," .. z, name .. ":" .. (direction or "")
    if state then
        local properties = {}
        for property, entry in pairs(state) do
            properties[#properties + 1] = property .. "=" .. type(entry) .. ":" .. string.format("%q", tostring(entry))
        end
        table.sort(properties)
        value = value .. ":" .. table.concat(properties, ",")
    end
    if observations[key] == value then return end
    if observation_count >= 8192 then observations, observation_count = {}, 0 end
    if not observations[key] then observation_count = observation_count + 1 end
    observations[key] = value
    for _, block in ipairs(blocks) do
        if block.x == x and block.y == y and block.z == z then
            block.name, block.direction, block.state = name, direction, state
            return
        end
    end
    blocks[#blocks + 1] = { name = name, x = x, y = y, z = z, direction = direction, state = state }
    if #blocks > config.block_queue_limit then
        local dropped = table.remove(blocks, 1)
        observations[dropped.x .. "," .. dropped.y .. "," .. dropped.z] = nil
    end
end

local function send(kind, data, options)
    socket.send(textutils.serializeJSON({ message = kind, data = data }, options))
end

function network.terminal_result(command, result, connection)
    if not registered or connection ~= network.connection_token() then return end
    result.request_id = command.request_id
    pcall(send, "terminal_result", result)
end

function network.run()
    local delay = config.reconnect_delay
    while true do
        if not network.has_credentials() then
            network.enrollment_required = true
            logger.status = "Enrollment required (E)"
            sleep(0.5)
        else
            logger.status = "Connecting"
            local url = config.server_url:gsub("^http", "ws"):gsub("/$", "") .. "/computer/ws"
            local ok, connection, connect_error = pcall(http.websocket, url, { Authorization = "Bearer " .. credentials.credential })
            if ok and connection then
                socket = connection
                local last_ack, last_heartbeat = os.epoch("utc"), 0
                local block_rate, log_rate = 300, 120
                local block_tokens, log_tokens = 0, 0
                local last_refill = os.epoch("utc")
                local blocked = {}
                local equip_revision, equipping = 0, false
                local mine_enabled, last_mine_tick, mine_active = false, 0, false
                local last_build_tick, build_active = 0, false
                local function report_items(data)
                    if equipping then return end
                    local revision = equip_revision
                    local equipped = equipped_snapshot()
                    -- Reading the equipped sides yields to the action worker.
                    if revision ~= equip_revision then return end
                    data.inventory, data.equipped = inventory_snapshot(), equipped
                    data.equipment_locks = equipment.locks()
                    if stationary_scan_handler then data.geo_scanner_equipped = geoscanner.equipped() end
                end
                local last_error, last_error_at
                local function observe_notice(message)
                    local now = os.epoch("utc")
                    if message.message == "heartbeat" then
                        last_ack, logger.last_ack = now, now
                    elseif message.message == "throttled" then
                        local info = type(message.data) == "table" and message.data or {}
                        local kind = type(info.kind) == "string" and info.kind or "frame"
                        local wait = math.max(1, math.min(3600, tonumber(info.retry_after) or 60))
                        local previous = blocked[kind] or 0
                        blocked[kind] = math.max(previous, now + wait * 1000)
                        if now >= previous then
                            local limit = type(info.limit) == "string" and "; " .. info.limit:sub(1, 60) or ""
                            logger.log("warning", "Upload limited (" .. kind .. limit .. "); backing off " .. wait .. "s", true)
                        end
                        if kind == "manual_result" or kind == "heartbeat" then
                            blocked.position = math.max(blocked.position or 0, now + wait * 1000)
                        end
                        if kind == "connection" then delay = wait; return true end
                    elseif message.message == "error" then
                        local reason = type(message.data) == "table" and message.data.message or "No rejection reason supplied"
                        reason = tostring(reason):gsub("[%c]", " "):sub(1, 180)
                        if reason ~= last_error or not last_error_at or now - last_error_at >= 1000 then
                            logger.log("warning", "Server rejected a packet: " .. reason, true)
                            last_error, last_error_at = reason, now
                        end
                    end
                    return false
                end
                local success, failure = pcall(function()
                    local data = telemetry_position()
                    report_items(data)
                    data.equipment_equip = equip_handler and equipment.can_equip() or nil
                    data.label = os.getComputerLabel() or ("Turtle " .. os.getComputerID())
                    data.type = "turtle"
                    data.program_control = program_handler and 1 or nil
                    data.update_control = program_handler and 1 or nil
                    data.manual_control = manual_handler and 1 or nil
                    data.mining_control = mine_tick and 1 or nil
                    data.build_control = build_tick and 1 or nil
                    data.stationary_scan = stationary_scan_handler and 1 or nil
                    data.stationary_scan_runs = stationary_scan_handler and 1 or nil
                    data.stationary_scan_full = stationary_scan_handler and 1 or nil
                    data.stationary_scan_manual_control = stationary_scan_handler and manual_handler and 1 or nil
                    data.terminal_control = terminal_handler and 1 or nil
                    data.filesystem = 1
                    data.file_read = 1
                    data.file_edit = filesystem.editor and 1 or nil
                    local edit_file
                    send("register", data)
                    parallel.waitForAny(function()
                        -- receive() can return nil without exposing the close reason.
                        -- Observe the event first so its server code/reason is retained,
                        -- including when the receiver is waiting for a turtle action.
                        while true do
                            local event, target, reason, code = os.pullEvent()
                            if target == url and event == "websocket_message" then
                                -- Manual and scanner handlers can yield to the action worker.
                                -- CC does not replay notices missed by that coroutine.
                                local decoded, message = pcall(textutils.unserializeJSON, reason)
                                if decoded and type(message) == "table" and observe_notice(message) then
                                    error("Server requested connection backoff", 0)
                                end
                            elseif target == url and (event == "websocket_closed" or event == "websocket_failure") then
                                error("WebSocket " .. (event == "websocket_closed" and "closed" or "failed")
                                    .. (code and " (code " .. tostring(code) .. ")" or "")
                                    .. ": " .. tostring(reason or "No close reason supplied"), 0)
                            end
                        end
                    end, function()
                        while true do
                            local raw = socket.receive()
                            if not raw then error("Connection closed", 0) end
                            local decoded, message = pcall(textutils.unserializeJSON, raw)
                            if decoded and type(message) == "table" then
                                if message.message == "registered" then
                                    connection_generation = connection_generation + 1
                                    registered, dirty, delay = true, true, config.reconnect_delay
                                    logger.status = "Connected"
                                    logger.info("Connected; idle until you choose an action")
                                    last_ack = os.epoch("utc")
                                    logger.last_ack = last_ack
                                    if type(message.limits) == "table" then
                                        block_rate = tonumber(message.limits.blocks_per_minute) or 300
                                        log_rate = tonumber(message.limits.logs_per_minute) or 120
                                        mine_enabled = message.limits.mining == 1
                                    end
                                elseif message.message == "file_read" then
                                    if registered then
                                        filesystem.read(message.data, function(result)
                                            send("file_result", result, { unicode_strings = true })
                                        end)
                                    end
                                elseif message.message == "file_edit" then
                                    if registered and filesystem.editor then
                                        edit_file = edit_file or filesystem.editor()
                                        local result = edit_file(message.data)
                                        if result then send("file_edit_result", result) end
                                    end
                                elseif message.message == "directory_list" then
                                    if registered then
                                        local result = filesystem.list(message.data)
                                        if result then
                                            -- CC serializes plain empty tables as {}, not [].
                                            if #result.entries == 0 then result.entries = textutils.empty_json_array end
                                            send("directory_result", result, { unicode_strings = true })
                                        end
                                    end
                                elseif message.message == "manual_control" then
                                    if registered and manual_handler then
                                        local result = manual_handler(message.data)
                                        if result then
                                            local now = os.epoch("utc")
                                            -- Publish completed actions without waiting for the
                                            -- quarter-second background telemetry tick.
                                            if now >= math.max(blocked.position or 0, blocked.frame or 0) then
                                                send("position", telemetry_position())
                                                dirty = false
                                            else dirty = true end
                                            send("manual_result", result)
                                        end
                                    end
                                elseif message.message == "stationary_scan" then
                                    local command = message.data
                                    if registered and stationary_scan_handler and type(command) == "table"
                                        and type(command.request_id) == "string" and #command.request_id == 32
                                        and command.request_id:match("^[a-f0-9]+$") then
                                        local result, snapshot = stationary_scan_handler(command)
                                        send("stationary_scan_result", result)
                                        if snapshot then network.queue_geoscan(command.request_id, snapshot, true) end
                                    end
                                elseif message.message == "mine_state" then
                                    if registered and mine_state and type(message.data) == "table" then
                                        mine_active = message.data.active == true
                                        mine_state(message.data)
                                    end
                                elseif message.message == "mine_probe" then
                                    if registered and mine_enabled and mine_tick and type(message.data) == "table" then
                                        local snapshot = mine_tick()
                                        if snapshot then
                                            snapshot.probe = message.data.id
                                            send("mine_tick", snapshot)
                                        end
                                    end
                                elseif message.message == "build_state" then
                                    if registered and build_state and type(message.data) == "table" then
                                        build_active = message.data.active == true
                                        build_state(message.data)
                                    end
                                elseif message.message == "build_probe" then
                                    if registered and build_tick and type(message.data) == "table" then
                                        local snapshot = build_tick()
                                        if snapshot then
                                            snapshot.probe = message.data.id
                                            send("build_tick", snapshot)
                                        end
                                    end
                                elseif message.message == "terminal_command" then
                                    local command = message.data
                                    if registered and terminal_handler and type(command) == "table"
                                        and type(command.request_id) == "string" and #command.request_id == 32
                                        and command.request_id:match("^[a-f0-9]+$")
                                        and not terminal_requests[command.request_id]
                                        and type(command.command) == "string" and #command.command <= 512
                                        and command.command:find("%S") and not command.command:find("[%c]") then
                                        local id = command.request_id
                                        terminal_requests[id] = true
                                        terminal_order[#terminal_order + 1] = id
                                        if #terminal_order > 32 then
                                            terminal_requests[table.remove(terminal_order, 1)] = nil
                                        end
                                        local now = os.epoch("utc")
                                        if type(command.expires_at_ms) ~= "number" or command.expires_at_ms <= now
                                            or command.expires_at_ms > now + 30000 then
                                            send("terminal_result", { request_id = id, status = "expired" })
                                        elseif not terminal_handler(command) then
                                            send("terminal_result", { request_id = id, status = "busy" })
                                        end
                                        dirty = true
                                    end
                                elseif message.message == "program_control" then
                                    local command = message.data
                                    if type(command) == "table" and type(command.request_id) == "string"
                                        and #command.request_id == 32 and command.request_id:match("^[a-f0-9]+$") then
                                        local id, status = command.request_id, program_results[command.request_id]
                                        if not status then
                                            status = "unsupported"
                                            if type(command.expires_at_ms) ~= "number" or command.expires_at_ms <= os.epoch("utc")
                                                or command.expires_at_ms > os.epoch("utc") + 30000 then
                                                status = "expired"
                                            elseif registered and command.program == "equipment" then
                                                if command.action == "equip" then
                                                    if equip_handler then
                                                        equip_revision, equipping = equip_revision + 1, true
                                                        local handled, result = pcall(equip_handler, command)
                                                        equipping = false
                                                        status = handled and result or "error"
                                                    end
                                                else
                                                    local handled, result = pcall(equipment.set_lock,
                                                        command.side, command.locked, command.item)
                                                    status = handled and result or "error"
                                                end
                                                local now = os.epoch("utc")
                                                if status == "accepted" and now >= math.max(blocked.position or 0, blocked.frame or 0) then
                                                    local position = telemetry_position()
                                                    report_items(position)
                                                    send("position", position)
                                                end
                                            elseif registered and command.program == "refuel" then
                                                local handled, result = pcall(refuel.configure, command.enabled)
                                                status = handled and result or "error"
                                                if status == "accepted" and os.epoch("utc") >= math.max(blocked.position or 0, blocked.frame or 0) then
                                                    send("position", telemetry_position())
                                                end
                                            elseif registered and program_handler and ((command.program == "explorer"
                                                and (command.action == "start" or command.action == "pause"))
                                                or (command.program == "controller" and command.action == "update")) then
                                                local handled, result = pcall(program_handler, command.action)
                                                local allowed = { accepted=true, already_running=true, pausing=true, idle=true, busy=true }
                                                status = handled and allowed[result] and result or "error"
                                            end
                                            program_results[id] = status
                                            program_order[#program_order + 1] = id
                                            if #program_order > 32 then program_results[table.remove(program_order, 1)] = nil end
                                        end
                                        send("program_result", { request_id = id, status = status })
                                        dirty = true
                                    end
                                elseif message.message == "heartbeat" then
                                    observe_notice(message)
                                elseif message.message == "enrollment_required" then
                                    network.enrollment_required, credentials = true, nil
                                    logger.log("warning", "Device access revoked or invalid. Press E for a new enrollment key.", true)
                                    return
                                elseif message.message == "throttled" then
                                    if observe_notice(message) then return end
                                elseif message.message == "error" then
                                    observe_notice(message)
                                end
                            end
                        end
                    end, function()
                        while true do
                            sleep(0.25)
                            local now = os.epoch("utc")
                            local elapsed = math.max(0, now - last_refill) / 60000
                            last_refill = now
                            block_tokens = math.min(5, block_tokens + elapsed * block_rate)
                            log_tokens = math.min(5, log_tokens + elapsed * log_rate)
                            if now - last_ack > config.heartbeat_timeout * 1000 then error("Heartbeat timed out", 0) end
                            if registered then
                                local position = telemetry_position()
                                -- Heartbeats are independent of upload backoff.
                                if now - last_heartbeat >= config.heartbeat_interval * 1000 then
                                    report_items(position)
                                    send("heartbeat", position)
                                    position.inventory, position.equipped = nil, nil
                                    position.equipment_locks = nil
                                    last_heartbeat = now
                                end
                                if dirty and now >= math.max(blocked.position or 0, blocked.frame or 0) then send("position", position); dirty = false end
                                if mine_enabled and mine_tick and now >= math.max(blocked.mine_tick or 0, blocked.frame or 0)
                                    and now - last_mine_tick >= (mine_active and 500 or 1500) then
                                    local mine = mine_tick()
                                    if mine then send("mine_tick", mine) end
                                    last_mine_tick = now
                                end
                                if build_tick and now >= math.max(blocked.build_tick or 0, blocked.frame or 0)
                                    and now - last_build_tick >= (build_active and 500 or 1500) then
                                    local snapshot = build_tick()
                                    if snapshot then send("build_tick", snapshot) end
                                    last_build_tick = now
                                end
                                for _ = 1, 5 do
                                    if log_tokens < 1 or not logger.pending[1] or now < math.max(blocked.log or 0, blocked.frame or 0) then break end
                                    local entry = logger.pending[1]
                                    send("log", { level = entry.level, message = entry.message })
                                    table.remove(logger.pending, 1)
                                    log_tokens = log_tokens - 1
                                end
                                for _ = 1, 5 do
                                    if block_tokens < 1 or not blocks[1] or now < math.max(blocked.block or 0, blocked.frame or 0) then break end
                                    send("block", blocks[1]); table.remove(blocks, 1)
                                    block_tokens = block_tokens - 1
                                end
                            end
                        end
                    end, upload_geoscans)
                end)
                network.close()
                if not success then
                    local reason = tostring(failure or "Unknown socket error"):gsub("[%c]", " "):sub(1, 180)
                    logger.warning("Disconnected: " .. reason .. "; retrying automatically")
                end
            else
                logger.status = "Offline"
                local reason = tostring((ok and connect_error or connection) or "No connection returned"):gsub("[%c]", " "):sub(1, 180)
                logger.warning("Connection failed: " .. reason .. "; check server address and network permissions")
            end
            sleep(delay)
            delay = math.min(delay * 2, 60)
        end
    end
end

return network
