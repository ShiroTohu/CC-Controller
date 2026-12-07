-- Bounded browsing and editing of turtle files.
local browser = {}
local file_limit = 65536
local controller_files = {
    ["startup.lua"] = true, ["main.lua"] = true, ["update.lua"] = true,
    [".controller-version.json"] = true, [".controller-installer.lua"] = true,
    [".controller-mine-reservation.json"] = true, [".controller-mine-action.json"] = true,
    [".controller-mine-result.json"] = true,
    [".controller-build-reservation.json"] = true, [".controller-build-action.json"] = true,
    [".controller-build-result.json"] = true,
    ["position.json"] = true, ["exploration.json"] = true,
    ["exploration.json.bak"] = true, ["exploration.json.tmp"] = true,
}

local function safe_name(name)
    return type(name) == "string" and #name > 0 and #name <= 128
        and name ~= "." and name ~= ".." and not name:find("[/\\%c]")
end

local function safe_path(path)
    if type(path) ~= "string" or #path > 512 or path:sub(1, 1) ~= "/"
        or path:find('[\\"*:<>?|%c]') then return false end
    if path == "/" then return true end
    if path:sub(-1) == "/" or path:find("//", 1, true) then return false end
    for part in path:gmatch("[^/]+") do
        if part:match("^%s") or part:match("[%s.]$") then return false end
    end
    return true
end

local function writable_path(path)
    if not safe_path(path) or fs.combine(path) ~= path:sub(2) then return false end
    local relative = path:sub(2):lower()
    local root = relative:match("^[^/]+")
    return root ~= "controller" and root ~= "rom" and not controller_files[relative]
        and not ("/" .. relative .. "/"):find("/credentials.json/", 1, true)
end

local function read_text(path)
    local file = assert(fs.open(path, "rb"))
    local ok, content = pcall(file.read, file_limit + 1)
    file.close()
    assert(ok)
    return content or ""
end

local function save_text(command, content, previous)
    local path = command.path
    if not fs.exists(path) or fs.isDir(path) then return "missing" end
    local current = read_text(path)
    if current == content then return "ok" end
    if current ~= previous then return "conflict" end

    -- Stage the replacement beside the original so failed writes cannot truncate it.
    local prefix = (path:match("^(.*)/") or "") .. "/.cc-editor-" .. command.request_id
    local temporary, backup = prefix .. ".tmp", prefix .. ".bak"
    if fs.exists(temporary) or fs.exists(backup) then return "unavailable" end
    local file
    local ok = pcall(function()
        file = assert(fs.open(temporary, "wb"))
        file.write(content)
        file.close()
        file = nil
        fs.move(path, backup)
        local replaced = pcall(fs.move, temporary, path)
        if not replaced then
            fs.move(backup, path)
            error("Cannot replace file")
        end
        pcall(fs.delete, backup)
    end)
    if file then pcall(file.close) end
    if not ok then pcall(fs.delete, temporary) end
    return ok and "ok" or "unavailable"
end

local function apply_edit(command, content, previous)
    local path, action = command.path, command.action
    if not writable_path(path) then return "forbidden" end
    if action == "save" then
        if path == "/" or fs.isReadOnly(path) then return "forbidden" end
        return save_text(command, content, previous)
    end
    if action == "delete" then
        if path == "/" or fs.isReadOnly(path) or fs.isDir(path) then return "forbidden" end
        if not fs.exists(path) then return "missing" end
        fs.delete(path)
        return "ok"
    end
    if action ~= "create_file" and action ~= "create_folder" and action ~= "rename" then
        return "forbidden"
    end
    if not safe_name(command.name) or (action == "rename" and path == "/") then return "forbidden" end
    local parent = action == "rename" and (path:match("^(.*)/") or "") or path
    local destination = (parent == "/" and "" or parent) .. "/" .. command.name
    if not writable_path(destination) or fs.isReadOnly(destination) then return "forbidden" end
    if not fs.exists(parent) or not fs.isDir(parent) then return "missing" end
    if fs.exists(destination) then return "exists" end
    if action == "rename" then
        if not fs.exists(path) then return "missing" end
        -- Renames stay in the same folder. Do not move the root of a mounted drive.
        if fs.isReadOnly(path) or fs.getDrive(path) ~= fs.getDrive(parent) then return "forbidden" end
        fs.move(path, destination)
    elseif action == "create_folder" then
        fs.makeDir(destination)
    else
        local file = assert(fs.open(destination, "wb"))
        file.close()
    end
    return "ok"
end

local function decode_chunk(hex)
    if type(hex) ~= "string" or #hex > 4096 or #hex % 2 ~= 0 or hex:find("[^0-9a-f]") then return nil end
    return (hex:gsub("..", function(byte) return string.char(tonumber(byte, 16)) end))
end

-- Each connection buffers at most one save. The filesystem is touched only
-- after all ordered chunks arrive, before the request expires.
function browser.editor()
    local save
    return function(command)
        if type(command) ~= "table" or type(command.request_id) ~= "string"
            or #command.request_id ~= 32 or not command.request_id:match("^[a-f0-9]+$") then return end
        local function result(status)
            save = nil
            return { request_id = command.request_id, status = status }
        end
        local now = os.epoch("utc")
        if type(command.expires_at_ms) ~= "number" or command.expires_at_ms <= now
            or command.expires_at_ms > now + 30000 then return result("expired") end
        local content, previous
        if command.action == "save" then
            if command.offset == 0 then
                save = { id = command.request_id, path = command.path, expires = command.expires_at_ms,
                    offset = 0, content = {}, previous = {} }
            end
            if not save or save.id ~= command.request_id or save.path ~= command.path
                or save.expires ~= command.expires_at_ms or save.offset ~= command.offset
                or save.offset >= file_limit or type(command.final) ~= "boolean" then
                return result("unavailable")
            end
            content, previous = decode_chunk(command.content), decode_chunk(command.previous)
            if not content or not previous or content:find("\0", 1, true) or previous:find("\0", 1, true) then
                return result("unavailable")
            end
            table.insert(save.content, content)
            table.insert(save.previous, previous)
            save.offset = save.offset + 2048
            if not command.final then return end
            content, previous = table.concat(save.content), table.concat(save.previous)
        end
        local ok, status = pcall(apply_edit, command, content, previous)
        return result(ok and status or "unavailable")
    end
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
