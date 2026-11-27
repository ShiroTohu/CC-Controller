-- A checkpoint plus one recovery copy; never stores device secrets.
local store = {}
function store.load()
    for _, path in ipairs({ "exploration.json", "exploration.json.bak" }) do
        if fs.exists(path) then
            local file = fs.open(path, "r")
            if file then
                local ok, value = pcall(textutils.unserializeJSON, file.readAll())
                file.close()
                if ok and type(value) == "table" then return value end
            end
        end
    end
end
function store.save(state)
    local file, reason = fs.open("exploration.json.tmp", "w")
    if not file then error("Cannot checkpoint exploration: " .. tostring(reason), 0) end
    file.write(textutils.serializeJSON(state)); file.close()
    if fs.exists("exploration.json") then
        if fs.exists("exploration.json.bak") then fs.delete("exploration.json.bak") end
        fs.move("exploration.json", "exploration.json.bak")
    end
    fs.move("exploration.json.tmp", "exploration.json")
end
return store
