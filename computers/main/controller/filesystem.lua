-- Bounded read-only browsing. No shell, writes, or recursive traversal.
local browser = {}

local function safe_name(name)
    return type(name) == "string" and #name > 0 and #name <= 128
        and name ~= "." and name ~= ".." and not name:find("[/\\%c]")
end

local function safe_path(path)
    if type(path) ~= "string" or #path > 512 or path:sub(1, 1) ~= "/"
        or path:find("[\\%c]") then return false end
    if path == "/" then return true end
    if path:sub(-1) == "/" or path:find("//", 1, true) then return false end
    for part in path:gmatch("[^/]+") do
        if part == "." or part == ".." then return false end
    end
    return true
end

function browser.list(command)
    if type(command) ~= "table" or type(command.request_id) ~= "string"
        or #command.request_id ~= 32 or not command.request_id:match("^[a-f0-9]+$")
        or not safe_path(command.path) or type(command.offset) ~= "number"
        or command.offset % 1 ~= 0 or command.offset < 0 or command.offset > 10000 then return nil end
    local result = { request_id = command.request_id, path = command.path,
        offset = command.offset, status = "unavailable", entries = {} }
    local now = os.epoch("utc")
    if type(command.expires_at_ms) ~= "number" or command.expires_at_ms <= now
        or command.expires_at_ms > now + 30000 then
        result.status = "expired"
        return result
    end
    local ok = pcall(function()
        if not fs.exists(command.path) or not fs.isDir(command.path) then
            result.status = "not_directory"
            return
        end
        local names = fs.list(command.path)
        if #names > 10000 then result.status = "too_large"; return end
        table.sort(names)
        -- Never silently omit unusual names or produce an oversized websocket frame.
        for _, name in ipairs(names) do
            if not safe_name(name) then result.status = "too_large"; return end
        end
        for index = command.offset + 1, math.min(#names, command.offset + 16) do
            local name = names[index]
            local path = (command.path == "/" and "" or command.path) .. "/" .. name
            result.entries[#result.entries + 1] = { name = name, directory = fs.isDir(path) }
        end
        if command.offset + #result.entries < #names then
            result.next_offset = command.offset + #result.entries
        end
        result.status = "ok"
    end)
    if not ok then result.status = "unavailable"; result.entries = {}; result.next_offset = nil end
    return result
end

function browser.read(command, emit)
    if type(command) ~= "table" or type(command.request_id) ~= "string"
        or #command.request_id ~= 32 or not command.request_id:match("^[a-f0-9]+$")
        or not safe_path(command.path) then return end
    local result = { request_id = command.request_id, path = command.path,
        status = "unavailable", size = 0, offset = 0, data_hex = "" }
    local now = os.epoch("utc")
    if type(command.expires_at_ms) ~= "number" or command.expires_at_ms <= now
        or command.expires_at_ms > now + 30000 then
        result.status = "expired"; emit(result); return
    end
    -- Enrollment secrets are never exposed, including credentials on mounted disks.
    if (command.path:match("([^/]+)$") or ""):lower() == "credentials.json" then
        result.status = "forbidden"; emit(result); return
    end
    local file, content
    local ok = pcall(function()
        if not fs.exists(command.path) or fs.isDir(command.path) then
            result.status = "not_file"; return
        end
        if fs.getSize(command.path) > 65536 then result.status = "too_large"; return end
        file = fs.open(command.path, "rb")
        if not file then return end
        content = file.read(65537) or ""
        if #content > 65536 then content = nil; result.status = "too_large"; return end
        result.status = "ok"
    end)
    if file then pcall(file.close) end
    if not ok then result.status = "unavailable"; content = nil end
    if result.status ~= "ok" or #content == 0 then emit(result); return end
    -- Snapshot once, then send ordered binary-safe chunks below the 16 KiB frame limit.
    for offset = 0, #content - 1, 4096 do
        local bytes = content:sub(offset + 1, offset + 4096)
        emit({ request_id = command.request_id, path = command.path, status = "ok",
            offset = offset, size = #content,
            data_hex = (bytes:gsub(".", function(char) return string.format("%02x", char:byte()) end)) })
    end
end

return browser
