-- Allowlisted, expiring, connection-bound single actions. Never executes source or digs.
local manual = {}
function manual.new(services)
    local token, connection, deadline
    local results, order = {}, {}
    local moves = { forward=true, back=true, turnLeft=true, turnRight=true, up=true, down=true }
    local function clear() token, connection, deadline = nil, nil, nil end
    local function active()
        if token and (services.now() >= deadline or services.connection() ~= connection) then clear() end
        return token ~= nil
    end
    local function owns(session_id)
        return active() and token == session_id
    end
    local function valid_deadline(expires, now)
        return type(expires) == "number" and expires > now and expires <= now + 30000
    end
    local function renew(session_id, expires)
        local now = services.now()
        if not owns(session_id) or not valid_deadline(expires, now) then return false end
        deadline = math.min(expires, now + 15000)
        return true
    end
    local function handle(command)
        if type(command) ~= "table" or type(command.request_id) ~= "string"
            or #command.request_id ~= 32 or not command.request_id:match("^[a-f0-9]+$") then return nil end
        if results[command.request_id] then return results[command.request_id] end
        local now = services.now()
        local status, detail = "unsupported", ""
        local observations
        if not valid_deadline(command.expires_at_ms, now) then status = "expired"
        elseif type(command.session_id) ~= "string" or #command.session_id ~= 32
            or not command.session_id:match("^[a-f0-9]+$") then status = "error"
        elseif not valid_deadline(command.lease_expires_at_ms, now) then status = "expired"
        elseif command.action == "begin" then
            if active() or not services.available() or not services.connection() then status = "busy"
            else
                token, connection, deadline = command.session_id, services.connection(), math.min(command.lease_expires_at_ms, now + 15000)
                status = "ready"
            end
        elseif not owns(command.session_id) then status = "expired"
        elseif command.action == "end" then clear(); status = "released"
        elseif command.action == "ping" then deadline = math.min(command.lease_expires_at_ms, now + 15000); status = "ok"
        elseif command.action == "inspect" and services.inspect then
            if not services.available() then status = "busy"
            else
                deadline = math.min(command.lease_expires_at_ms, now + 15000)
                local ok, rows = pcall(services.inspect)
                if ok then status, observations = "ok", rows else status, detail = "error", tostring(rows):sub(1,160) end
            end
        elseif command.action == "calibrate" and services.correct then
            if not services.available() then status = "busy"
            else
                local ok, success, reason = pcall(services.correct, command.position)
                status = ok and success and "ok" or "error"
                if not ok or not success then detail = tostring(reason or "Position correction failed"):sub(1, 160) end
            end
        elseif moves[command.action] then
            if not services.available() then status = "busy"
            else
                deadline = math.min(command.lease_expires_at_ms, now + 15000)
                local ok, success, reason = pcall(services.execute, command.action)
                status = not ok and "error" or success and "ok" or "blocked"
                if not success or not ok then detail = tostring(reason or "Movement blocked"):sub(1, 160) end
            end
        end
        local result = { request_id=command.request_id, status=status, detail=detail }
        if services.pose then result.position = services.pose(); result.position.facing = nil end
        result.observations = observations
        results[command.request_id] = result; order[#order + 1] = command.request_id
        if #order > 32 then results[table.remove(order, 1)] = nil end
        return result
    end
    return { handle=handle, active=active, owns=owns, renew=renew, clear=clear }
end
return manual
