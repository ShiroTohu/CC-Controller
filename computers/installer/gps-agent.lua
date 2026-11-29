-- Dedicated GPS host presence agent. Identity/coordinates are saved by the wizard.
local file = assert(fs.open('/gps-host.json', 'r'), 'GPS host configuration missing')
local config = textutils.unserializeJSON(file.readAll()); file.close()
assert(type(config)=='table' and type(config.credential)=='string' and type(config.server_url)=='string', 'Invalid GPS host configuration')
local function presence()
    while true do
        local url = config.server_url:gsub('^http','ws') .. '/computer/ws'
        local ok, socket = pcall(http.websocket, url, {Authorization='Bearer '..config.credential})
        if ok and socket then
            local revoked = false
            pcall(function()
                local pose={x=config.x,y=config.y,z=config.z,direction='north'}
                local register={x=config.x,y=config.y,z=config.z,direction='north',type='gps',label=os.getComputerLabel() or ('GPS '..os.getComputerID())}
                socket.send(textutils.serializeJSON({message='register',data=register}))
                local last_ack=os.epoch('utc')
                parallel.waitForAny(function()
                    while true do
                        local raw=socket.receive()
                        if not raw then return end
                        local message=textutils.unserializeJSON(raw)
                        if message and (message.message=='registered' or message.message=='heartbeat') then last_ack=os.epoch('utc') end
                        if message and message.message=='enrollment_required' then revoked=true;return end
                    end
                end,function()
                    while true do
                        sleep(5)
                        if os.epoch('utc')-last_ack>20000 then return end
                        socket.send(textutils.serializeJSON({message='heartbeat',data=pose}))
                    end
                end)
            end)
            pcall(socket.close)
            if revoked then print('GPS enrollment revoked. GPS broadcasting continues; re-enroll to restore explorer status.');return end
        end
        sleep(5)
    end
end
parallel.waitForAny(function()
    shell.run('gps','host',tostring(config.x),tostring(config.y),tostring(config.z))
    print('GPS hosting stopped; presence stopped too.')
end, function()
    presence()
    -- Revocation only stops private reporting, not the Minecraft broadcaster.
    while true do sleep(60) end
end)
