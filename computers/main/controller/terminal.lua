-- Run a single CraftOS program and capture its text without redirecting the dashboard.
local terminal = {}
local output_limit, rows, columns = 2048, 24, 80
local input_events = {
    char = true, paste = true, key = true, key_up = true,
    mouse_click = true, mouse_up = true, mouse_drag = true, mouse_scroll = true,
}

local function capture()
    local view = window.create(term.current(), 1, 1, columns, rows, false)
    local lines, chars, truncated = {}, 0, false
    local function append(line)
        line = line:gsub("%s+$", "") .. "\n"
        local remaining = output_limit - chars
        if #line > remaining then truncated = true end
        if remaining <= 0 then return end
        line = line:sub(1, remaining)
        lines[#lines + 1], chars = line, chars + #line
    end
    local scroll = view.scroll
    function view.scroll(count)
        for y = 1, math.min(count, rows) do append(view.getLine(y)) end
        scroll(count)
    end
    return view, function()
        local last = rows
        while last > 0 and not view.getLine(last):find("%S") do last = last - 1 end
        for y = 1, last do append(view.getLine(y)) end
        return table.concat(lines):gsub("\n+$", ""), truncated
    end
end

-- Browser commands keep their own working directory, path and aliases. The
-- physical dashboard's parent shell is restored even when a program fails.
function terminal.new(shell)
    local function settings()
        return { dir = shell.dir(), path = shell.path(), aliases = shell.aliases() }
    end
    local function restore(saved)
        shell.setDir(fs.isDir(saved.dir) and saved.dir or "/")
        shell.setPath(saved.path)
        for alias in pairs(shell.aliases()) do shell.clearAlias(alias) end
        for alias, program in pairs(saved.aliases) do shell.setAlias(alias, program) end
    end
    local remote = settings()

    return function(command, stopping)
        local dashboard = settings()
        restore(remote)
        local view, output = capture()
        local selected = view
        local thread = coroutine.create(function() return shell.run(command) end)
        local function resume(...)
            local previous = term.redirect(selected)
            local ok, result = coroutine.resume(thread, ...)
            selected = term.current()
            term.redirect(previous)
            return ok, result
        end
        local timer = os.startTimer(14)
        local ok, result = resume()
        local cancelled = false
        while ok and coroutine.status(thread) ~= "dead" do
            local event = table.pack(os.pullEventRaw())
            local name = event[1]
            cancelled = cancelled or stopping() or (name == "timer" and event[2] == timer)
            -- Let a native action finish so the movement wrapper can record
            -- the pose, even when the browser disconnected in the meantime.
            if cancelled and result ~= "turtle_response" then
                resume("terminate")
                break
            end
            if not input_events[name] and (result == nil or result == name) then
                ok, result = resume(table.unpack(event, 1, event.n))
                if cancelled and result ~= "turtle_response" then
                    if coroutine.status(thread) ~= "dead" then resume("terminate") end
                    break
                end
            end
        end
        os.cancelTimer(timer)
        remote = settings()
        restore(dashboard)
        local text, truncated = output()
        return {
            status = cancelled and "timeout" or (ok and result == true and "ok" or "error"),
            output = text,
            truncated = truncated,
        }
    end
end

return terminal
