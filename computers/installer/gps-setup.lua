-- Interactive CC:Tweaked GPS host setup/test. Never overwrites existing files.
local server_argument = ...
local function ask(prompt, mask)
    write(prompt)
    local value = read(mask)
    if not value then return nil end
    value = value:match("^%s*(.-)%s*$")
    if value:lower() == "q" then return nil end
    return value
end
local function yes(prompt)
    local value = ask(prompt .. " [y/N] ")
    return value and value:lower() == "y"
end
local function coordinate(axis, limit)
    while true do
        local value = ask(axis .. " coordinate (q cancels): ")
        if not value then return nil end
        local number = tonumber(value)
        if number and number == math.floor(number) and math.abs(number) <= limit then return number end
        print("Enter a whole-number coordinate within +/-" .. limit .. ".")
    end
end
local function save_new(path, content)
    if fs.exists(path) or fs.exists(path .. ".tmp") then
        print("Not replacing existing " .. path .. " (or its temporary file).")
        return false
    end
    local file = fs.open(path .. ".tmp", "w")
    if not file then print("Cannot write " .. path .. "; check disk space."); return false end
    file.write(content); file.close()
    fs.move(path .. ".tmp", path)
    return true
end

print("CC-Controller GPS setup")
print("Four stationary host computers, each with a wireless/Ender modem.")
print("Keep all four loaded in the same dimension as your turtles.")
print("Use a 3D arrangement: three corners at one height and a fourth above the first.")
print("Example COMPUTER blocks: (100,70,100), (108,70,100), (100,70,108), (100,78,100).")
print("These are examples only. Use F3 Targeted Block coordinates for YOUR computer.")
print("1: Configure this dedicated GPS host computer")
print("2: Test GPS from this computer/turtle (does not move it)")
local mode = ask("Choose 1 or 2 (q cancels): ")
if mode ~= "1" and mode ~= "2" then print("Cancelled; nothing changed."); return end
local modem = peripheral.find("modem", function(_, candidate) return candidate.isWireless() end)
if not modem then
    print("No wireless modem found. Attach a wireless or Ender modem, then rerun this wizard.")
    print("A wired modem is not sufficient for GPS.")
    return
end
if mode == "2" then
    print("Locating... (up to 5 seconds)")
    local x,y,z = gps.locate(5, false)
    if x then print(string.format("GPS position: %.3f, %.3f, %.3f",x,y,z))
    else
        print("No fix. Check all four hosts are running, loaded and in this dimension.")
        print("Check exact computer-block coordinates and the non-flat arrangement.")
        print("Normal wireless modems have limited range; prefer Ender modems.")
    end
    return
end
print("Run host setup on a stationary, dedicated COMPUTER, not a moving turtle.")
if turtle then print("This is a turtle. Host setup refused; choose GPS test instead."); return end
local x = coordinate("X",30000000); if not x then print("Cancelled; nothing changed."); return end
local y = coordinate("Y",2048); if not y then print("Cancelled; nothing changed."); return end
local z = coordinate("Z",30000000); if not z then print("Cancelled; nothing changed."); return end
local command = string.format("gps host %d %d %d",x,y,z)
print("Host command: " .. command)
print("Check these are the coordinates of THIS computer block, not the player or modem.")
if not yes("Save this host configuration?") then print("Cancelled; nothing changed."); return end
local code = string.format('shell.run("gps", "host", "%d", "%d", "%d")\n',x,y,z)
if yes("Link this GPS computer to the CC-Controller explorer? (one key per host)") then
    for _,path in ipairs({'/gps-host.lua','/gps-host.json','/gps-agent.lua'})do
        if fs.exists(path) then print('Existing '..path..' preserved. Review the existing GPS installation before enrolling again.');return end
    end
    local base = server_argument or ask('Controller API URL: ')
    if not base or not base:match('^https?://[^%s]+$') then print('Invalid controller API URL; nothing changed.');return end
    base=base:gsub('/+$','')
    local downloaded,response=pcall(http.get,{url=base..'/gps-agent.lua',timeout=15})
    if not downloaded or not response then print('Cannot download GPS presence agent; nothing changed.');return end
    local status,agent=response.getResponseCode(),response.readAll();response.close()
    if status~=200 or #agent>65536 or not load(agent,'@gps-agent','t',_ENV) then print('Invalid GPS agent download; nothing changed.');return end
    local key=ask('Paste a new GPS enrollment key from the website (hidden): ','*')
    if not key or key=='' then print('Cancelled; nothing changed.');return end
    local body={key=key,minecraft_id=os.getComputerID(),x=x,y=y,z=z,direction='north',device_type='gps'}
    local enrolled,reply=pcall(http.post,base..'/api/v1/auth/device/enroll',textutils.serializeJSON(body),{['Content-Type']='application/json'})
    key,body.key=nil,nil
    if not enrolled or not reply then print('Enrollment failed; check the key, API address and HTTP permissions.');return end
    local code_status,raw=reply.getResponseCode(),reply.readAll();reply.close()
    local decoded,identity=pcall(textutils.unserializeJSON,raw)
    if code_status~=200 or not decoded or type(identity)~='table' or type(identity.credential)~='string' then print('Enrollment rejected; use a fresh key for this host.');return end
    local config={credential=identity.credential,device_id=identity.device_id,server_url=base,x=x,y=y,z=z}
    if not save_new('/gps-host.json',textutils.serializeJSON(config)) or not save_new('/gps-agent.lua',agent) then
        print('Enrollment succeeded but local saving failed; fix storage before re-enrolling.');return
    end
    code='local run=assert(loadfile("/gps-agent.lua",nil,_ENV));run()\n'
    print('GPS host enrolled. It appears in the GPS explorer group when started.')
end
if not save_new("/gps-host.lua", code) then
    print("Existing files were preserved. Review /gps-host.lua before changing it manually.")
    return
end
print("Saved /gps-host.lua. Run 'gps-host' to start hosting.")
if yes("Start this GPS host automatically after reboot?") then
    if fs.exists("/startup") or fs.exists("/startup.lua") then
        print("Existing startup preserved. Add shell.run(\"/gps-host.lua\") yourself if appropriate.")
    elseif save_new("/startup.lua", 'shell.run("/gps-host.lua")\n') then
        print("Saved /startup.lua. This dedicated host will start after reboot.")
    end
end
print("Repeat on the other three hosts, using EACH computer's own coordinates.")
print("Once all four are hosting, run 'gps locate' on a modem-equipped turtle.")
if yes("Start GPS hosting now? (runs until terminated)") then shell.run("/gps-host.lua") end
