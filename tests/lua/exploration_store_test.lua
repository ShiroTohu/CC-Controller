-- lua tests/lua/exploration_store_test.lua
package.path = "computers/main/?.lua;" .. package.path
local files, fail_move = {}, false
textutils = { serializeJSON = function(value) return value end,
    unserializeJSON = function(value) return value end }
fs = {
    exists = function(path) return files[path] ~= nil end,
    delete = function(path) files[path] = nil end,
    move = function(from, to)
        if fail_move and from == "exploration.json.tmp" then error("Simulated interrupted rename") end
        assert(files[from]); assert(not files[to])
        files[to], files[from] = files[from], nil
    end,
    open = function(path, mode)
        if mode == "r" and not files[path] then return nil end
        return { write = function(value) files[path] = value end,
            readAll = function() return files[path] end, close = function() end }
    end,
}
local store = require("controller/exploration_store")
assert(store.load() == nil)
store.save({ version = 1, steps = 1 })
assert(store.load().steps == 1)
fail_move = true
assert(not pcall(store.save, { version = 1, steps = 2 }))
assert(store.load().steps == 1, "must recover backup after interruption between renames")
assert(not pcall(store.save, { version = 1, steps = 3 }))
assert(store.load().steps == 1, "another interrupted save must not delete the only recovery copy")
fail_move = false
store.save({ version = 1, steps = 4 })
assert(store.load().steps == 4)
print("Lua checkpoint tests passed: save, restart and interrupted-rename recovery")
