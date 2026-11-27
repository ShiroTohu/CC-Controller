-- Controller installer/update entry point. Runtime state is never part of the manifest.
local arguments = { ... }
local BASE_URL = (arguments[1] or "http://localhost:8000"):gsub("/+$", "")
if not BASE_URL:match("^https?://[^%s]+$") then error("Expected an HTTP(S) server URL", 0) end

local function download(url)
    local response = http.get({ url = url, timeout = 15 })
    if not response then error("Cannot download " .. url, 0) end
    local status = response.getResponseCode()
    local content = response.readAll(); response.close()
    if status ~= 200 then error("Download failed (HTTP " .. status .. "): " .. url, 0) end
    return content
end

local function write(path, content)
    local parent = fs.getDir(path)
    if parent ~= "" and not fs.exists(parent) then fs.makeDir(parent) end
    local file = fs.open(path, "w")
    if not file then error("Cannot write " .. path .. "; retry update before rebooting", 0) end
    file.write(content); file.close()
end

print("ComputerCraft Controller Installer / Update")
print("Fetching manifest from " .. BASE_URL)
local manifest = textutils.unserializeJSON(download(BASE_URL .. "/manifest"))
if type(manifest) ~= "table" or type(manifest.files) ~= "table" or #manifest.files == 0
    or type(manifest.version) ~= "string" or #manifest.version ~= 64
    or not manifest.version:match("^[a-f0-9]+$") then
    error("Invalid or outdated server manifest; no files changed", 0)
end

-- Download and syntax-check everything before replacing any installed program.
local staged, paths = {}, {}
for _, entry in ipairs(manifest.files) do
    local path = type(entry) == "table" and entry.path
    if type(path) ~= "string" or path:sub(1, 1) == "/" or path:find("\\", 1, true)
        or path:find("..", 1, true) or not path:match("%.lua$") or paths[path]
        or type(entry.url) ~= "string" or entry.url:sub(1, 11) ~= "/computers/" then
        error("Invalid manifest file; no files changed", 0)
    end
    paths[path] = true
    path = "/" .. path
    -- Preserve custom server/timing settings on every subsequent install.
    if path == "/controller/config.lua" and fs.exists(path) then
        print("Keeping existing controller/config.lua")
    else
        print("Downloading " .. entry.path)
        local content = download(BASE_URL .. entry.url)
        if path == "/controller/config.lua" then
            content = content:gsub('server_url = "[^"]*"', function()
                return "server_url = " .. string.format("%q", BASE_URL)
            end, 1)
        end
        local chunk, reason = load(content, "@" .. entry.path, "t", _ENV)
        if not chunk then error("Invalid Lua in " .. entry.path .. ": " .. tostring(reason), 0) end
        staged[#staged + 1] = { path = path, content = content }
    end
end

for _, entry in ipairs(staged) do write(entry.path, entry.content) end
-- Only acknowledge the version after every file has been written successfully.
write("/.controller-version.json", textutils.serializeJSON({ version = manifest.version, server_url = BASE_URL }))
print("Installed " .. #staged .. " files. Credentials, position and exploration state kept.")
print("Type reboot to load the controller. Future updates: update.lua")
