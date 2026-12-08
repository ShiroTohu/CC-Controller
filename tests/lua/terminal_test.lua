local path = "computers/main/controller/terminal.lua"
local current = {}
local dashboard = current
term = {
    current = function() return current end,
    redirect = function(target)
        local prior = current
        current = target
        return prior
    end,
}
window = {
    create = function()
        local lines = {}
        return {
            getLine = function(row) return lines[row] or "" end,
            setLine = function(row, value) lines[row] = value end,
            scroll = function(count)
                for i = 1, 24 do lines[i] = lines[i + count] end
            end,
        }
    end,
}
fs = { isDir = function() return true end }
local delivered = {}
local events = {}
os.startTimer = function() return 7 end
os.cancelTimer = function(id) assert(id == 7) end
os.pullEventRaw = function()
    assert(term.current() == dashboard, "shell output must not intercept dashboard events")
    local event = assert(table.remove(events, 1), "missing event")
    return table.unpack(event)
end

local dir, path_setting, aliases = "/", "root-path", {}
local completed_move
local shell = {
    dir = function() return dir end,
    setDir = function(value) dir = value end,
    path = function() return path_setting end,
    setPath = function(value) path_setting = value end,
    aliases = function()
        local copy = {}
        for k, v in pairs(aliases) do copy[k] = v end
        return copy
    end,
    setAlias = function(alias, program) aliases[alias] = program end,
    clearAlias = function(alias) aliases[alias] = nil end,
    run = function(line)
        local view = term.current()
        assert(view ~= dashboard)
        delivered[#delivered + 1] = line
        if line == 'echo "hi there"' then
            view.setLine(1, "hi there      ")
            return true
        elseif line == "cd rom" then
            dir = "/rom"
            return true
        elseif line == "pwd" then
            view.setLine(1, dir)
            return true
        elseif line == "long" then
            for i = 1, 50 do
                view.setLine(24, string.rep("x", 80))
                view.scroll(1)
            end
            return true
        elseif line == "await action" then
            local event = coroutine.yield("turtle_response")
            completed_move = event == "turtle_response"
            assert(coroutine.yield("timer") == "terminate")
            return false
        end
        view.setLine(1, "No such program")
        return false
    end,
}
local run = dofile(path).new(shell)
local function send(line) return run(line, function() return false end) end
local response = send('echo "hi there"')
assert(response.status == "ok" and response.output == "hi there" and not response.truncated)
assert(delivered[1] == 'echo "hi there"')
assert(send("cd rom").status == "ok" and dir == "/")
assert(send("pwd").output == "/rom" and dir == "/")
assert(send("missing").status == "error")
response = send("long")
assert(response.truncated and #response.output <= 2048)
events = { { "timer", 7 }, { "char", "w" }, { "turtle_response", 3 } }
assert(send("await action").status == "timeout" and completed_move)
assert(term.current() == dashboard and #events == 0)
print("Terminal: native shell dispatch, private capture, session directory, bounded output, and native-action completion")
