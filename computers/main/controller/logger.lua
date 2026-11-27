local config = require("controller/config")
local logger = { entries = {}, pending = {}, offset = 0, status = "Offline", last_ack = nil }
local screen = term.current()
local level_colors = { debug = colors.gray, info = colors.lightGray, warning = colors.yellow, error = colors.red }

local function bounded_push(list, entry)
    list[#list + 1] = entry
    if #list > config.log_limit then table.remove(list, 1) end
end

function logger.log(level, message, local_only)
    level = level_colors[level] and level or "info"
    message = tostring(message):gsub("[%c]", " "):sub(1, config.log_message_limit)
    local entry = { level = level, message = message, time = os.date("%H:%M:%S") }
    bounded_push(logger.entries, entry)
    if not local_only then bounded_push(logger.pending, entry) end
    if logger.offset > 0 then
        local width = screen.getSize()
        logger.offset = logger.offset + math.ceil((#message + 19) / width)
    end
end

for _, level in ipairs({ "debug", "info", "warning", "error" }) do
    logger[level] = function(message) logger.log(level, message) end
end

function logger.scroll(delta)
    logger.offset = math.max(0, logger.offset + delta)
end

function logger.draw(position, program)
    local width, height = screen.getSize()
    local color = screen.isColor()
    local function row(y, text, tint)
        if y < 1 or y > height then return end
        screen.setCursorPos(1, y)
        screen.setTextColor(color and (tint or colors.white) or colors.white)
        screen.clearLine()
        screen.write(text:sub(1, width))
    end
    screen.setBackgroundColor(colors.black)
    row(1, (os.getComputerLabel() or ("Turtle " .. os.getComputerID())), colors.cyan)
    row(2, "Connection: " .. logger.status, logger.status == "Connected" and colors.lime or colors.orange)
    local heartbeat = logger.last_ack and (math.floor((os.epoch("utc") - logger.last_ack) / 1000) .. "s ago") or "waiting"
    row(3, "Heartbeat: " .. heartbeat)
    row(4, string.format("XYZ %d %d %d | %s", position.x, position.y, position.z, position.facing))
    row(5, "Program: " .. program)
    row(6, logger.update_available and "Update available! Q, then run update.lua" or string.rep("-", width),
        logger.update_available and colors.yellow or colors.gray)

    local rows = {}
    for _, entry in ipairs(logger.entries) do
        local text = entry.time .. " [" .. entry.level:upper() .. "] " .. entry.message
        for start = 1, #text, width do
            rows[#rows + 1] = { text = text:sub(start, start + width - 1), level = entry.level }
        end
    end
    local available = math.max(0, height - 8)
    logger.offset = math.min(logger.offset, math.max(0, #rows - available))
    local finish = #rows - logger.offset
    local start = math.max(1, finish - available + 1)
    for index = 1, available do
        local entry = rows[start + index - 1]
        if start + index - 1 > finish then entry = nil end
        row(6 + index, entry and entry.text or "", entry and level_colors[entry.level])
    end
    row(height - 1, "W/S move A/D turn Space/Shift up/down", colors.gray)
    row(height, "R explore X pause Q quit E enroll PgUp/Dn logs", colors.gray)
    screen.setCursorBlink(false)
end

return logger
