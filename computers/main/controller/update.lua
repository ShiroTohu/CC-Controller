-- Updates are advertised, never installed automatically.
local config = require("controller/config")
local logger = require("controller/logger")
local updater = {}

local function installed_version()
    if not fs.exists("/.controller-version.json") then return nil end
    local file = fs.open("/.controller-version.json", "r")
    if not file then return nil end
    local ok, value = pcall(textutils.unserializeJSON, file.readAll())
    file.close()
    if ok and type(value) == "table" and value.server_url == config.server_url:gsub("/+$", "") then
        return value.version
    end
end

function updater.check()
    local ok, response = pcall(http.get, {
        url = config.server_url:gsub("/+$", "") .. "/manifest", timeout = 10,
    })
    if not ok or not response then return false end
    local status = response.getResponseCode()
    local raw = response.readAll(); response.close()
    if status ~= 200 or #raw > 65536 then return false end
    local decoded, manifest = pcall(textutils.unserializeJSON, raw)
    if not decoded or type(manifest) ~= "table" or type(manifest.version) ~= "string"
        or #manifest.version ~= 64 or not manifest.version:match("^[a-f0-9]+$") then return false end
    logger.update_available = manifest.version ~= installed_version()
    return true
end

function updater.run()
    while true do
        -- A failed check must not stop telemetry, movement, or the dashboard.
        pcall(updater.check)
        sleep(300)
    end
end

return updater
