-- Run from repository root; CC:Tweaked APIs mocked.
package.path = "computers/main/?.lua;" .. package.path
local browser = require("controller/filesystem")
os.epoch = function() return 1000 end
local calls = 0
local names = { "startup.lua", "controller", "credentials.json" }
fs = {
    exists = function(path) return path ~= "/missing" end,
    isDir = function(path) return path == "/" or path == "/controller" end,
    list = function(path) calls = calls + 1; return path == "/controller" and {} or names end,
    open = function() error("Must not open files") end,
}
local function request(changes)
    local command = { request_id = string.rep("a", 32), path = "/", offset = 0, expires_at_ms = 2000 }
    for k, v in pairs(changes or {}) do command[k] = v end
    return browser.list(command)
end
local result = request()
assert(result.status == "ok" and #result.entries == 3)
assert(result.entries[1].name == "controller" and result.entries[1].directory)
assert(result.entries[2].name == "credentials.json" and not result.entries[2].directory)
assert(result.entries[2].content == nil)
assert(request({path="/controller"}).status == "ok")
assert(#request({path="/controller"}).entries == 0)
assert(request({path="/missing"}).status == "not_directory")
assert(request({path="/startup.lua"}).status == "not_directory")
local before = calls
for _, path in ipairs({"../secret", "/a/../b", "/a//b", "/a/", "/a\\b", "/a\nb", "/" .. string.rep("x", 513)}) do
    assert(request({path=path}) == nil)
end
assert(request({offset=-1}) == nil)
assert(request({offset=0.5}) == nil)
assert(request({request_id="bad"}) == nil)
assert(request({expires_at_ms=999}).status == "expired")
assert(request({expires_at_ms=999999}).status == "expired")
assert(calls == before)
names = {}
for i = 1, 40 do names[i] = string.format("file%02d.lua", i) end
result = request()
assert(#result.entries == 16 and result.next_offset == 16)
result = request({offset=16})
assert(#result.entries == 16 and result.next_offset == 32)
result = request({offset=32})
assert(#result.entries == 8 and result.next_offset == nil)
names = {string.rep("x", 129)}
assert(request().status == "too_large")
names = {"bad\nname"}
assert(request().status == "too_large")
fs.list = function() error("disk removed") end
assert(request().status == "unavailable")
print("Filesystem passed: names-only, pagination, validation, expiry, empty/missing folders and disk errors")
local contents = "print('hello')\n"
local opened, closed = 0, 0
fs = {
    exists = function(path) return path ~= "/missing" end,
    isDir = function(path) return path == "/" end,
    getSize = function() return #contents end,
    open = function(path, mode)
        assert(mode == "rb" and not path:lower():find("credentials.json", 1, true))
        opened = opened + 1
        return {
            read = function(limit) assert(limit == 65537); return contents:sub(1, limit) end,
            close = function() closed = closed + 1 end,
        }
    end,
}
local function read(changes)
    local command = { request_id = string.rep("a", 32), path = "/main.lua", expires_at_ms = 2000 }
    for k, v in pairs(changes or {}) do command[k] = v end
    local chunks = {}
    browser.read(command, function(chunk) chunks[#chunks + 1] = chunk end)
    return chunks
end
local chunks = read()
assert(#chunks == 1 and chunks[1].status == "ok" and chunks[1].size == #contents)
local function decode(hex) return (hex:gsub("..", function(pair) return string.char(tonumber(pair,16)) end)) end
assert(decode(chunks[1].data_hex) == contents)
assert(opened == closed)
assert(read({path="/"})[1].status == "not_file")
assert(read({path="/missing"})[1].status == "not_file")
local before_open = opened
assert(read({path="/credentials.json"})[1].status == "forbidden")
assert(read({path="/disk/CREDENTIALS.JSON"})[1].status == "forbidden")
assert(read({expires_at_ms=999})[1].status == "expired")
assert(#read({path="/a/../credentials.json"}) == 0)
assert(opened == before_open)
contents = string.rep("-- hello\n", 7281):sub(1,65536)
chunks = read()
local reconstructed = ""
for _, chunk in ipairs(chunks) do
    assert(chunk.offset == #reconstructed and #chunk.data_hex <= 8192)
    reconstructed = reconstructed .. decode(chunk.data_hex)
end
assert(reconstructed == contents and #chunks == 16)
contents = string.rep("x",65537)
assert(read()[1].status == "too_large")
contents = ""
chunks = read()
assert(#chunks == 1 and chunks[1].data_hex == "" and chunks[1].size == 0)
fs.open = function() return {read=function() error("removed disk") end,close=function()closed=closed+1 end} end
assert(read()[1].status == "unavailable")
print("File reads passed: credential denial, bounded snapshots/chunks, empty files, expiry and closing handles on errors")

local disk = { [""] = true, ["/"] = true, ["/rom"] = true, ["/disk"] = true, ["/startup.lua"] = "protected" }
local fail_replace = false
fs = {
    combine = function(path) return path:sub(2) end,
    exists = function(path) return disk[path] ~= nil end,
    isDir = function(path) return disk[path] == true end,
    isReadOnly = function(path) return path:sub(1, 5) == "/rom/" end,
    getDrive = function(path) return path == "/disk" and "disk" or "hdd" end,
    makeDir = function(path) disk[path] = true end,
    move = function(from, to)
        assert(disk[from] ~= nil and disk[to] == nil)
        if fail_replace and from:match("%.tmp$") then error("disk write failed") end
        disk[to], disk[from] = disk[from], nil
    end,
    delete = function(path) disk[path] = nil end,
    open = function(path, mode)
        if mode == "rb" then
            return { read = function(limit) return disk[path]:sub(1, limit) end, close = function() end }
        end
        assert(mode == "wb")
        disk[path] = ""
        return { write = function(content) disk[path] = content end, close = function() end }
    end,
}
local editor = browser.editor()
local function edit(action, path, extra)
    local command = { request_id = string.rep("b", 32), expires_at_ms = 2000, action = action, path = path }
    for key, value in pairs(extra or {}) do command[key] = value end
    local result = editor(command)
    return result and result.status
end
assert(edit("create_folder", "/", { name = "work" }) == "ok")
assert(edit("create_file", "/work", { name = "new.lua" }) == "ok")
assert(edit("create_file", "/work", { name = "new.lua" }) == "exists")
assert(edit("rename", "/work/new.lua", { name = "edit.lua" }) == "ok")
assert(disk["/work/edit.lua"] == "" and not disk["/work/new.lua"])
assert(edit("rename", "/startup.lua", { name = "moved" }) == "forbidden")
assert(edit("rename", "/disk", { name = "disk-copy" }) == "forbidden")
assert(edit("create_file", "/work", { name = "CREDENTIALS.json" }) == "forbidden")
assert(edit("create_file", "/work", { name = "../x" }) == "forbidden")
assert(edit("create_file", "/missing", { name = "x" }) == "missing")

local path = "/work/edit.lua"
local first = { offset = 0, content = string.rep("78", 2048), previous = "", final = false }
local last = { offset = 2048, content = "e29883", previous = "", final = true }
assert(edit("save", path, first) == nil and disk[path] == "")
assert(edit("save", path, last) == "ok" and disk[path] == string.rep("x", 2048) .. decode(last.content))
assert(edit("save", path, { offset = 0, content = "61", previous = "", final = true }) == "conflict")
assert(edit("save", path, first) == nil)
assert(edit("save", path, { offset = 4096, content = "", previous = "", final = true }) == "unavailable")
disk[path] = "original"
fail_replace = true
assert(edit("save", path, { offset = 0, content = "61", previous = "6f726967696e616c", final = true }) == "unavailable")
assert(disk[path] == "original" and not disk["/work/.cc-editor-" .. string.rep("b", 32) .. ".tmp"])
assert(edit("delete", "/work") == "forbidden" and disk[path] == "original")
assert(edit("delete", "/startup.lua") == "forbidden" and disk["/startup.lua"] == "protected")
assert(edit("delete", path) == "ok" and disk[path] == nil)
print("File edits passed: create, rename, delete, protected paths, chunk assembly, stale saves and rollback")
