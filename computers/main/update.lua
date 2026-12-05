-- Run from the shell after quitting the controller with Q.
local previous = shell.dir()
shell.setDir("/")
local ok, failure = pcall(function()
    if fs.exists("/.controller-mine-reservation.json") then
        error("Finish or cancel Mine and reconnect the controller before updating", 0)
    end
    local config = dofile("/controller/config.lua")
    local base = config.server_url:gsub("/+$", "")
    print("Fetching latest controller installer...")
    local response = http.get({ url = base .. "/install.lua", timeout = 15 })
    if not response then error("Cannot contact controller server", 0) end
    local status = response.getResponseCode()
    local content = response.readAll(); response.close()
    if status ~= 200 then error("Installer download failed (HTTP " .. status .. ")", 0) end
    if not load(content, "@installer", "t", _ENV) then error("Invalid installer received", 0) end
    local path = "/.controller-installer.lua"
    local file = fs.open(path, "w")
    if not file then error("Cannot save installer", 0) end
    file.write(content); file.close()
    local success = shell.run(path, base)
    fs.delete(path)
    if not success then error("Update failed; run update.lua again before rebooting", 0) end
    print("Update installed. Type reboot to load the new controller.")
end)
shell.setDir(previous)
if not ok then printError(tostring(failure)) end
return ok
