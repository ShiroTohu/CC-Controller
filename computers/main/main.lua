-- Explicitly started with R on the dashboard. Never starts during boot.
local should_stop = ...
require("controller/exploration").run(function()
    return type(should_stop) == "function" and should_stop()
end)
