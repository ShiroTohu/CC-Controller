-- Dedicated GPS host presence agent. Identity/coordinates are saved by the wizard.
local file = assert(fs.open('/gps-host.json', 'r'), 'GPS host configuration missing')
local config = textutils.unserializeJSON(file.readAll()); file.close()
assert(type(config)=='table' and type(config.credential)=='string' and type(config.server_url)=='string', 'Invalid GPS host configuration')
local installed = assert(fs.open('/gps-agent.lua','r'), 'GPS agent missing')
local installed_source = installed.readAll(); installed.close()
local update_available, updating = false, false
local active_socket, update_queued
local results, order = {}, {}
local function apply_config(c)
    if type(c)~='table' or type(c.setup_id)~='string' or #c.setup_id~=32 or not c.setup_id:match('^[a-f0-9]+$') or (config.gps_setup_id and c.setup_id~=config.gps_setup_id) or type(c.revision)~='number' or c.revision%1~=0 or c.revision<1 then return false end
    if c.revision<(config.gps_revision or 0) then return false end
    if c.revision==(config.gps_revision or 0) and config.gps_enabled~=false then return true end
    local p,l=c.position,c.layout
    if type(p)~='table' or type(l)~='table' or type(l.center)~='table' or not config.gps_layout or l.role~=config.gps_layout.role then return false end
    if l.rotation~=0 and l.rotation~=90 and l.rotation~=180 and l.rotation~=270 then return false end
    local offsets={center={0,0,0},east={8,0,0},south={0,0,8},above={0,8,0}}
    local offset=offsets[l.role];if not offset then return false end
    local dx,dy,dz=table.unpack(offset)
    for _=1,l.rotation/90 do dx,dz=-dz,dx end
    for axis,delta in pairs({x=dx,y=dy,z=dz}) do
        local v=l.center[axis]
        if type(v)~='number' or v~=config.gps_layout.center[axis] or type(p[axis])~='number' or p[axis]%1~=0 or p[axis]~=v+delta or math.abs(p[axis])>(axis=='y' and 2048 or 30000000) then return false end
    end
    local next_config={};for k,v in pairs(config)do next_config[k]=v end
    next_config.x,next_config.y,next_config.z=p.x,p.y,p.z
    next_config.gps_layout,next_config.gps_revision,next_config.gps_enabled=l,c.revision,true
    next_config.gps_setup_id=c.setup_id
    local temporary,backup='/gps-host.json.update','/gps-host.json.backup'
    if fs.exists(temporary) or fs.exists(backup) then return false end
    local ok=pcall(function()
        local out=assert(fs.open(temporary,'w'));out.write(textutils.serializeJSON(next_config));out.close()
        fs.move('/gps-host.json',backup)
        local moved,reason=pcall(fs.move,temporary,'/gps-host.json')
        if not moved then fs.move(backup,'/gps-host.json');error(reason) end
        fs.delete(backup)
    end)
    if not ok then print('GPS configuration could not be saved; existing broadcast preserved.');return false end
    config=next_config
    os.queueEvent('gps_configuration_changed')
    return true
end
local function download_update()
    local ok,response=pcall(http.get,{url=config.server_url..'/gps-agent.lua',timeout=15})
    if not ok or not response then return nil end
    local status,source=response.getResponseCode(),response.readAll();response.close()
    if status~=200 or type(source)~='string' or #source>65536 or not load(source,'@gps-agent','t',_ENV) then return nil end
    return source
end
local function install_update()
    local source=download_update()
    if not source then print('GPS update download failed; existing agent preserved.');return false end
    if source==installed_source then update_available=false;return false end
    local temporary,backup='/gps-agent.lua.update','/gps-agent.lua.backup'
    if fs.exists(temporary) or fs.exists(backup) then print('GPS update staging files already exist; preserved for manual recovery.');return false end
    local out=fs.open(temporary,'w')
    if not out then print('Cannot stage GPS update; check disk space.');return false end
    out.write(source);out.close()
    fs.move('/gps-agent.lua',backup)
    local ok,reason=pcall(fs.move,temporary,'/gps-agent.lua')
    if not ok then fs.move(backup,'/gps-agent.lua');print('GPS update rolled back: '..tostring(reason));return false end
    fs.delete(backup)
    return true
end
local function presence()
    while true do
        local url = config.server_url:gsub('^http','ws') .. '/computer/ws'
        local ok, socket = pcall(http.websocket, url, {Authorization='Bearer '..config.credential})
        if ok and socket then
            active_socket=socket
            local revoked = false
            pcall(function()
                local pose={x=config.x,y=config.y,z=config.z,direction='north'}
                local register={x=config.x,y=config.y,z=config.z,direction='north',type='gps',label=os.getComputerLabel() or ('GPS '..os.getComputerID()),program_control=1,update_control=1,gps_config_control=1,program_status=updating and 'busy' or 'idle',update_available=update_available}
                socket.send(textutils.serializeJSON({message='register',data=register}))
                local last_ack=os.epoch('utc')
                parallel.waitForAny(function()
                    while true do
                        local raw=socket.receive()
                        if not raw then return end
                        local message=textutils.unserializeJSON(raw)
                        if message and (message.message=='registered' or message.message=='heartbeat') then last_ack=os.epoch('utc') end
                        if message and message.message=='enrollment_required' then revoked=true;return end
                        if message and message.message=='gps_config' and not updating then
                            if apply_config(message.data) then
                                pose.x,pose.y,pose.z=config.x,config.y,config.z
                                socket.send(textutils.serializeJSON({message='gps_config_result',data={setup_id=config.gps_setup_id,revision=config.gps_revision}}))
                            end
                        end
                        if message and message.message=='program_control' then
                            local c=message.data
                            if type(c)=='table' and type(c.request_id)=='string' and #c.request_id==32 and c.request_id:match('^[a-f0-9]+$') then
                                local status=results[c.request_id]
                                local launch=false
                                if not status then
                                    status='unsupported'
                                    if type(c.expires_at_ms)~='number' or c.expires_at_ms<=os.epoch('utc') or c.expires_at_ms>os.epoch('utc')+30000 then status='expired'
                                    elseif c.program=='controller' and c.action=='update' then
                                        status=updating and 'busy' or 'accepted'
                                        if status=='accepted' then updating=true;launch=true end
                                    end
                                    results[c.request_id]=status;order[#order+1]=c.request_id
                                    if #order>32 then results[table.remove(order,1)]=nil end
                                end
                                socket.send(textutils.serializeJSON({message='program_result',data={request_id=c.request_id,status=status}}))
                                if launch then update_queued=true;os.queueEvent('gps_controller_update',socket,c.expires_at_ms) end
                            end
                        end
                    end
                end,function()
                    while true do
                        sleep(5)
                        if os.epoch('utc')-last_ack>20000 then return end
                        pose.update_available=update_available
                        pose.program_status=updating and 'busy' or 'idle'
                        socket.send(textutils.serializeJSON({message='heartbeat',data=pose}))
                    end
                end)
            end)
            pcall(socket.close)
            if active_socket==socket then active_socket=nil end
            if not update_queued then updating=false end
            if revoked then print('GPS enrollment revoked. GPS broadcasting continues; re-enroll to restore explorer status.');return end
        end
        sleep(5)
    end
end
parallel.waitForAny(function()
    if not config.gps_layout then
        shell.run('gps','host',tostring(config.x),tostring(config.y),tostring(config.z))
        print('GPS hosting stopped; presence stopped too.');return
    end
    while true do
        local changed=false
        parallel.waitForAny(function()
            if config.gps_enabled==false then while true do sleep(60) end end
            shell.run('gps','host',tostring(config.x),tostring(config.y),tostring(config.z))
        end,function()
            os.pullEvent('gps_configuration_changed');changed=true
        end)
        if not changed then print('GPS hosting stopped; presence stopped too.');return end
    end
end, function()
    presence()
    -- Revocation only stops private reporting, not the Minecraft broadcaster.
    while true do sleep(60) end
end, function()
    while true do
        if not updating then
            local source=download_update()
            if source then update_available=source~=installed_source end
        end
        sleep(300)
    end
end, function()
    while true do
        local _,socket,expires=os.pullEvent('gps_controller_update')
        local ok,success=true,false
        if socket==active_socket and type(expires)=='number' and expires>os.epoch('utc') then
            ok,success=pcall(install_update)
        else print('GPS update cancelled before installation: expired or connection changed.') end
        if ok and success then print('GPS update installed; rebooting.');os.reboot();return end
        if not ok then print('GPS update failed: '..tostring(success)) end
        updating=false
        update_queued=false
    end
end)
