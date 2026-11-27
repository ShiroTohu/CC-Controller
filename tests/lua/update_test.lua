-- lua tests/lua/update_test.lua
package.path = "computers/main/?.lua;" .. package.path
local real_print = print
print = function() end
local base, version = "https://controller.example", string.rep("a", 64)
local files, downloads, writes, failed, invalid, disk_failure = {}, {}, {}, false, false, nil
local manifest = { version = version, files = {
    { path = "startup.lua", url = "/computers/main/startup.lua" },
    { path = "controller/config.lua", url = "/computers/main/controller/config.lua" },
    { path = "update.lua", url = "/computers/main/update.lua" },
} }
textutils = {
    unserializeJSON = function(value) if value == "manifest" then return manifest end; return value end,
    serializeJSON = function(value) return value end,
}
fs = {
    exists = function(path) return files[path] ~= nil end,
    getDir = function(path) return path:match("^(.*)/") end,
    makeDir = function() end,
    delete = function(path) files[path] = nil end,
    open = function(path, mode)
        if path == disk_failure then return nil end
        if mode == "r" then return { readAll = function() return files[path] end, close = function() end } end
        return { write = function(value) files[path] = value; writes[#writes + 1] = path end, close = function() end }
    end,
}
http = { get = function(options)
    local url = options.url
    downloads[#downloads + 1] = url
    if failed and url:match("update.lua$") then return nil end
    local content = url:match("/manifest$") and "manifest" or 'return {server_url = "http://localhost:8000"}'
    if invalid and url:match("update.lua$") then content = "invalid lua !" end
    return { getResponseCode = function() return 200 end, readAll = function() return content end, close = function() end }
end }
local installer = assert(loadfile("computers/installer/install.lua"))
files["/credentials.json"], files["/position.json"], files["/exploration/checkpoint.json"] = "secret", "position", "checkpoint"
installer(base)
assert(files["/controller/config.lua"]:find(base, 1, true))
assert(files["/.controller-version.json"].version == version)
files["/controller/config.lua"] = "custom config"
files["/startup.lua"] = "old startup"
writes, failed = {}, true
assert(not pcall(installer, base))
assert(#writes == 0 and files["/startup.lua"] == "old startup", "Failed download must not alter installed files")
failed, invalid = false, true
assert(not pcall(installer, base) and #writes == 0, "Invalid Lua must not be installed")
invalid, disk_failure = false, "/startup.lua"
manifest.version = string.rep("b", 64)
assert(not pcall(installer, base))
assert(files["/.controller-version.json"].version == version, "Failed write must not acknowledge the new version")
disk_failure = nil
installer(base)
assert(files["/controller/config.lua"] == "custom config")
assert(files["/credentials.json"] == "secret" and files["/position.json"] == "position")
assert(files["/exploration/checkpoint.json"] == "checkpoint")
assert(files["/.controller-version.json"].version == manifest.version)

local logger = {}
package.loaded["controller/config"] = { server_url = base }
package.loaded["controller/logger"] = logger
local updater = require("controller/update")
assert(updater.check() and logger.update_available == false)
manifest.version = version
assert(updater.check() and logger.update_available == true)
manifest.version = "invalid"
assert(not updater.check() and logger.update_available == true, "Bad/offline checks must not erase a known update")
manifest.version = version
files["/.controller-version.json"] = nil
assert(updater.check() and logger.update_available == true)

-- The command uses the configured server, restores the shell directory, and never reboots.
local directory, ran, errors = "/somewhere", nil, {}
shell = { dir = function() return directory end, setDir = function(value) directory = value end,
    run = function(path, url) ran = {path, url}; return true end }
printError = function(value) errors[#errors + 1] = value end
local old_dofile = dofile
dofile = function(path) assert(path == "/controller/config.lua"); return {server_url = base} end
old_dofile("computers/main/update.lua")
assert(directory == "/somewhere" and ran[2] == base and #errors == 0)
assert(files["/.controller-installer.lua"] == nil)
shell.run = function() return false end
old_dofile("computers/main/update.lua")
assert(#errors == 1 and directory == "/somewhere")
dofile, print = old_dofile, real_print
print("Lua update tests passed: version checks, staged downloads, config/state preservation, failures and shell command")
