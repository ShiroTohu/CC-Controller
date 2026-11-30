-- Interactive CC:Tweaked GPS host setup/test. Never overwrites existing files.
local server_argument, center_x, center_y, center_z, host_role, setup_mode = ...
local guided = setup_mode == 'guided'
local session_mode = center_x == 'session'
guided = guided or session_mode
local terminal=term
local styled=terminal and colors and terminal.getSize and terminal.setCursorPos and terminal.clear and terminal.setTextColor and terminal.setBackgroundColor
local color_terminal=styled and ((terminal.isColor and terminal.isColor()) or (terminal.isColour and terminal.isColour()))
local original_text=styled and terminal.getTextColor and terminal.getTextColor()
local original_background=styled and terminal.getBackgroundColor and terminal.getBackgroundColor()
local function restore_terminal()
    if original_text then terminal.setTextColor(original_text) end
    if original_background then terminal.setBackgroundColor(original_background) end
end
local function ink(color)
    if styled then terminal.setTextColor(color_terminal and color or colors.white) end
end
local raw_print=print
local function print(message)
    local text=tostring(message or '')
    if color_terminal then
        local lower=text:lower()
        if lower:find('failed',1,true) or lower:find('invalid',1,true) or lower:find('rejected',1,true) or lower:find('cannot ',1,true) or lower:find('no wireless',1,true) or lower:find('no fix',1,true) or lower:find('refused',1,true) then ink(colors.red)
        elseif lower:find('saved ',1,true) or lower:find('enrolled',1,true) or lower:find('gps position:',1,true) then ink(colors.lime)
        elseif lower:find('preserved',1,true) or lower:find('cancelled',1,true) or lower:find('whole-number',1,true) then ink(colors.yellow)
        else ink(colors.lightGray) end
    end
    raw_print(text)
end
local function screen(step,title,hint)
    if styled then
        terminal.setBackgroundColor(colors.black)
        terminal.clear();terminal.setCursorPos(1,1)
        local width=terminal.getSize()
        local heading=' CC-CONTROLLER / GPS'
        terminal.setBackgroundColor(color_terminal and colors.blue or colors.black)
        ink(colors.white)
        write(heading:sub(1,width)..string.rep(' ',math.max(0,width-#heading)))
        terminal.setBackgroundColor(colors.black)
        terminal.setCursorPos(1,3)
    else raw_print('CC-Controller GPS setup') end
    ink(colors and (step==4 and colors.lime or colors.cyan));raw_print(string.format('STEP %d / 4   %s',step,title))
    ink(colors and colors.gray);raw_print('Connect > Position > Install > Ready')
    raw_print('')
    ink(colors and colors.white);raw_print(hint)
    raw_print('')
end
local function run_setup()
local function ask(prompt, mask)
    ink(colors and colors.cyan)
    if styled then
        raw_print(prompt)
        write(' > ')
        terminal.setBackgroundColor(color_terminal and colors.gray or colors.black)
    else write(prompt) end
    ink(colors and colors.white)
    local value = read(mask)
    if styled then terminal.setBackgroundColor(colors.black) end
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

screen(1,'Connect this computer',guided and 'Attach a wireless or Ender modem to this computer.' or 'Set up a dedicated GPS host, or test an existing signal.')
if not guided then
print("Use four stationary computers in the same dimension.")
print("Place three in an L and one above the center.")
print("1: Configure this dedicated GPS host computer")
print("2: Test GPS from this computer/turtle (does not move it)")
end
local mode = guided and '1' or ask("Choose 1 or 2 (q cancels): ")
if mode ~= "1" and mode ~= "2" then print("Cancelled; nothing changed."); return end
local modem = peripheral.find("modem", function(_, candidate) return candidate.isWireless() end)
if not modem then
    print("No wireless modem found. Attach a wireless or Ender modem, then rerun this wizard.")
    print("A wired modem is not sufficient for GPS.")
    return
end
if mode == "2" then
    screen(2,'Test the signal','This test is stationary: your turtle will not move.')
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
local x,y,z,gps_layout,session_key,session_setup,session_revision
if session_mode then
    print('Paste the key shown for this computer in the app.')
    print('Your key stays hidden. Type q to cancel.')
    session_key=ask('Paste this computer\'s enrollment key (hidden): ','*')
    if not session_key or session_key=='' then print('Cancelled; nothing changed.');return end
    local base=(server_argument or ''):gsub('/+$','')
    local body={op='gps-layout',key=session_key,minecraft_id=os.getComputerID(),device_type='gps',x=0,y=0,z=0,direction='north'}
    local ok,reply=pcall(http.post,base..'/api/v1/auth/device/enroll',textutils.serializeJSON(body),{['Content-Type']='application/json'})
    body.key=nil
    if not ok or not reply then print('Cannot retrieve GPS layout; check the key and API address.');return end
    local status,raw=reply.getResponseCode(),reply.readAll();reply.close()
    local decoded,layout=pcall(textutils.unserializeJSON,raw)
    if status~=200 or not decoded or type(layout)~='table' then print('GPS setup key rejected or center not ready.');return end
    host_role=layout.role
    session_setup,session_revision=layout.setup_id,layout.revision or 0
    if host_role=='center' and not layout.center then
        screen(2,'Locate the center','Look at THIS computer block. Open F3 > Targeted Block.')
        print('Enter the CENTER COMPUTER block coordinates from F3 Targeted Block.')
        x=coordinate('Center X',30000000);if not x then return end
        y=coordinate('Center Y',2048);if not y then return end
        z=coordinate('Center Z',30000000);if not z then return end
        gps_layout={center={x=x,y=y,z=z},role='center',rotation=layout.rotation}
    else
        screen(2,'Position received','The center computer supplied this host\'s coordinates.')
        if type(layout.center)~='table' or type(layout.position)~='table' then print('Connect the center computer first.');return end
        x,y,z=layout.position.x,layout.position.y,layout.position.z
        if type(x)~='number' or type(y)~='number' or type(z)~='number' then print('Invalid GPS position received.');return end
        gps_layout={center=layout.center,role=host_role,rotation=layout.rotation}
    end
    print(string.format('Assigned role: %s. Position: %d %d %d.',host_role,x,y,z))
elseif center_x or center_y or center_z or host_role then
    screen(2,'Check this host','Verify the assigned computer position before saving.')
    local offsets={center={0,0,0},east={8,0,0},south={0,0,8},above={0,8,0}}
    local cx,cy,cz=tonumber(center_x),tonumber(center_y),tonumber(center_z)
    local delta=offsets[host_role or '']
    if not cx or not cy or not cz or cx~=math.floor(cx) or cy~=math.floor(cy) or cz~=math.floor(cz) or not delta
        or math.abs(cx)>30000000 or math.abs(cy)>2048 or math.abs(cz)>30000000 then
        print('Invalid center coordinates or GPS host role; nothing changed.');return
    end
    x,y,z=cx+delta[1],cy+delta[2],cz+delta[3]
    if math.abs(x)>30000000 or math.abs(y)>2048 or math.abs(z)>30000000 then print('GPS layout exceeds world bounds; nothing changed.');return end
    gps_layout={center={x=cx,y=cy,z=cz},role=host_role}
    print(string.format('Role: %s. Center: %d %d %d. This host: %d %d %d.',host_role,cx,cy,cz,x,y,z))
    print('Confirm this computer is physically placed at that role offset.')
else
    screen(2,'Locate this computer','Use F3 > Targeted Block, not your player coordinates.')
    x=coordinate('X',30000000);if not x then print('Cancelled; nothing changed.');return end
    y=coordinate('Y',2048);if not y then print('Cancelled; nothing changed.');return end
    z=coordinate('Z',30000000);if not z then print('Cancelled; nothing changed.');return end
end
local command = string.format("gps host %d %d %d",x,y,z)
print("Host command: " .. command)
if session_setup and session_revision==0 then
    print('Provisional position. Verify rotation in the app after all four connect.')
else print("Check these are the coordinates of THIS computer block, not the player or modem.") end
if not yes("Save this host configuration?") then print("Cancelled; nothing changed."); return end
local code = string.format('shell.run("gps", "host", "%d", "%d", "%d")\n',x,y,z)
screen(3,'Install this host','Saving only new files. Existing files are never replaced.')
if guided or yes("Link this GPS computer to the CC-Controller explorer? (one key per host)") then
    for _,path in ipairs({'/gps-host.lua','/gps-host.json','/gps-agent.lua'})do
        if fs.exists(path) then print('Existing '..path..' preserved. Review the existing GPS installation before enrolling again.');return end
    end
    local base = server_argument or ask('Controller API URL: ')
    if not base or not base:match('^https?://[^%s]+$') then print('Invalid controller API URL; nothing changed.');return end
    base=base:gsub('/+$','')
    print('Downloading the GPS agent...')
    local downloaded,response=pcall(http.get,{url=base..'/gps-agent.lua',timeout=15})
    if not downloaded or not response then print('Cannot download GPS presence agent; nothing changed.');return end
    local status,agent=response.getResponseCode(),response.readAll();response.close()
    if status~=200 or #agent>65536 or not load(agent,'@gps-agent','t',_ENV) then print('Invalid GPS agent download; nothing changed.');return end
    local key=session_key or ask('Paste a new GPS enrollment key from the website (hidden): ','*')
    if not key or key=='' then print('Cancelled; nothing changed.');return end
    local body={key=key,minecraft_id=os.getComputerID(),x=x,y=y,z=z,direction='north',device_type='gps'}
    body.gps_layout=gps_layout
    print('Enrolling this computer securely...')
    local enrolled,reply=pcall(http.post,base..'/api/v1/auth/device/enroll',textutils.serializeJSON(body),{['Content-Type']='application/json'})
    key,body.key,session_key=nil,nil,nil
    if not enrolled or not reply then print('Enrollment failed; check the key, API address and HTTP permissions.');return end
    local code_status,raw=reply.getResponseCode(),reply.readAll();reply.close()
    local decoded,identity=pcall(textutils.unserializeJSON,raw)
    if code_status~=200 or not decoded or type(identity)~='table' or type(identity.credential)~='string' then print('Enrollment rejected; use a fresh key for this host.');return end
    local config={credential=identity.credential,device_id=identity.device_id,server_url=base,x=x,y=y,z=z}
    config.gps_layout=gps_layout
    if session_setup then
        config.gps_setup_id=session_setup
        config.gps_revision=session_revision
        config.gps_enabled=session_revision>0
    end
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
local startup_preserved=false
if guided or yes("Start this GPS host automatically after reboot?") then
    if fs.exists("/startup") or fs.exists("/startup.lua") then
        startup_preserved=true
        print("Existing startup preserved. Add shell.run(\"/gps-host.lua\") yourself if appropriate.")
    elseif save_new("/startup.lua", 'shell.run("/gps-host.lua")\n') then
        print("Saved /startup.lua. This dedicated host will start after reboot.")
    end
end
screen(4,'Ready','GPS host configuration saved successfully.')
if startup_preserved then
    print('Existing startup preserved. Add shell.run("/gps-host.lua") for automatic startup.')
end
if session_setup and session_revision==0 then
    print('Next: connect the other hosts in the application.')
    print('When all four are green, confirm their rotation.')
    print('Broadcasting starts only after that confirmation.')
else
    print("Once all four are hosting, run 'gps locate' on a turtle.")
end
if guided or yes("Start GPS hosting now? (runs until terminated)") then
    restore_terminal()
    shell.run("/gps-host.lua")
end
end
local ok,reason=pcall(run_setup)
restore_terminal()
if not ok then error(reason,0) end
