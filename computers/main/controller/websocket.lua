local config = require("controller/config")
local logger = require("controller/logger")
local positioning = require("controller/positioning")
local network = {}
local socket
local dirty = true
local blocks = {}
local registered = false

function network.position_changed() dirty = true end

function network.block(name, x, y, z, direction)
    -- Deduplicate queued observations and cap memory while offline.
    for _, block in ipairs(blocks) do
        if block.x == x and block.y == y and block.z == z then
            block.name, block.direction = name, direction
            return
        end
    end
    blocks[#blocks + 1] = { name = name, x = x, y = y, z = z, direction = direction }
    if #blocks > config.block_queue_limit then table.remove(blocks, 1) end
end

local function send(kind, data)
    socket.send(textutils.serializeJSON({ message = kind, data = data }))
end

function network.close()
    if socket then pcall(socket.close) end
    socket = nil
    registered = false
    logger.status = "Offline"
end

function network.run()
    local delay = config.reconnect_delay
    while true do
        logger.status = "Connecting"
        local url = config.server_url:gsub("^http", "ws"):gsub("/$", "")
            .. "/computer/ws?id=" .. os.getComputerID()
        local ok, connection, reason = pcall(http.websocket, url)
        if ok and connection then
            socket = connection
            local last_ack = os.epoch("utc")
            local last_heartbeat = 0
            local success, failure = pcall(function()
                local data = positioning.get()
                data.facing = nil
                data.label = os.getComputerLabel() or ("Turtle " .. os.getComputerID())
                data.type = "turtle"
                send("register", data)
                parallel.waitForAny(function()
                    while true do
                        local raw = socket.receive()
                        if not raw then error("Connection closed", 0) end
                        local decoded, message = pcall(textutils.unserializeJSON, raw)
                        if decoded and type(message) == "table" then
                            if message.message == "registered" then
                                registered = true
                                dirty = true
                                delay = config.reconnect_delay
                                logger.status = "Connected"
                                logger.info("Connected; idle until you choose an action")
                                last_ack = os.epoch("utc")
                                logger.last_ack = last_ack
                            elseif message.message == "heartbeat" then
                                last_ack = os.epoch("utc")
                                logger.last_ack = last_ack
                            elseif message.message == "error" then
                                -- Do not forward a rejection as another rejected log packet.
                                logger.log("warning", "Server rejected a packet; check coordinates/data", true)
                            end
                        end
                    end
                end, function()
                    while true do
                        sleep(0.25)
                        local now = os.epoch("utc")
                        if now - last_ack > config.heartbeat_timeout * 1000 then
                            error("Heartbeat acknowledgement timed out", 0)
                        end
                        if registered then
                            local position = positioning.get()
                            position.facing = nil
                            if now - last_heartbeat >= config.heartbeat_interval * 1000 then
                                send("heartbeat", position)
                                last_heartbeat = now
                            end
                            if dirty then
                                send("position", position)
                                dirty = false
                            end
                            -- Small batches yield regularly so the UI remains responsive.
                            for _ = 1, 8 do
                                local entry = logger.pending[1]
                                if not entry then break end
                                send("log", { level = entry.level, message = entry.message })
                                table.remove(logger.pending, 1)
                            end
                            for _ = 1, 8 do
                                if not blocks[1] then break end
                                send("block", blocks[1])
                                table.remove(blocks, 1)
                            end
                        end
                    end
                end)
            end)
            network.close()
            if not success then logger.warning("Disconnected: " .. tostring(failure)) end
        else
            logger.status = "Offline"
            logger.warning("Connection failed: " .. tostring(ok and reason or connection))
        end
        sleep(delay)
        delay = math.min(delay * 2, 30)
    end
end

return network
