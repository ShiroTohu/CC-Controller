local real_print = print
local function run(inputs, files, wireless, is_turtle, fix, linked)
    local saved = {}
    for _,key in ipairs({'print','write','read','fs','peripheral','turtle','gps','shell','http','textutils'})do saved[key]=_G[key] end
    local previous_id=os.getComputerID
    os.getComputerID=function()return 12 end
    textutils={serializeJSON=function(value)if value.key then assert(value.device_type=='gps' and value.key=='one-time');return 'request' end;return 'saved:'..value.credential end,
        unserializeJSON=function()return{credential='private-credential',device_id=9}end}
    http={get=function()return{getResponseCode=function()return 200 end,readAll=function()return'return true'end,close=function()end}end,
        post=function(url,body)assert(url=='http://fixture/api/v1/auth/device/enroll' and body=='request');return{getResponseCode=function()return 200 end,readAll=function()return'identity'end,close=function()end}end}
    local output,started,writes = {},{},0
    print=function(text)output[#output+1]=tostring(text or '')end
    write=function()end
    read=function()assert(#inputs>0,'Unexpected prompt');return table.remove(inputs,1)end
    peripheral={find=function(_,filter)local m={isWireless=function()return wireless end};if filter('left',m)then return m end end}
    turtle=is_turtle and {} or nil
    gps={locate=function()if fix then return 1,64,-3 end end}
    shell={run=function(path)started[#started+1]=path;return true end}
    fs={exists=function(path)return files[path]~=nil end,
        open=function(path)local content='';return{write=function(value)content=content..value end,close=function()files[path]=content;writes=writes+1 end}end,
        move=function(from,to)assert(not files[to]);files[to]=files[from];files[from]=nil end}
    local ok,reason=pcall(assert(loadfile('computers/installer/gps-setup.lua')))
    for _,key in ipairs({'print','write','read','fs','peripheral','turtle','gps','shell','http','textutils'})do _G[key]=saved[key] end
    os.getComputerID=previous_id
    assert(ok,reason)
    return table.concat(output,'\n'),started,writes
end
local files={}
local out,started=run({'1','invalid','10','64','20','y','n','y','y'},files,true,false)
assert(files['/gps-host.lua']:find('"10", "64", "20"',1,true))
assert(files['/startup.lua']=='shell.run("/gps-host.lua")\n' and started[1]=='/gps-host.lua')
assert(out:find('whole-number',1,true),'Invalid coordinates must be retried')
files={['/startup.lua']='existing controller',['/position.json']='position',['/credentials.json']='secret'}
run({'1','-10','64','20','y','n','y','n'},files,true,false)
assert(files['/startup.lua']=='existing controller' and files['/position.json']=='position' and files['/credentials.json']=='secret')
files={['/gps-host.lua']='existing host'}
out,started=run({'1','10','64','20','y','n'},files,true,false)
assert(files['/gps-host.lua']=='existing host' and #started==0)
files={};out=run({'1','q'},files,true,false);assert(next(files)==nil)
files={};out=run({'1'},files,false,false);assert(next(files)==nil and out:find('No wireless modem',1,true))
files={};out=run({'1'},files,true,true);assert(next(files)==nil and out:find('Host setup refused',1,true))
files={};out=run({'2'},files,true,true,true);assert(next(files)==nil and out:find('GPS position:',1,true))
files={};out=run({'2'},files,true,true,false);assert(next(files)==nil and out:find('No fix.',1,true))
files={};out=run({'1','10','64','20','y','y','http://fixture','one-time','y','n'},files,true,false,nil,true)
assert(files['/gps-host.json']=='saved:private-credential' and files['/gps-agent.lua']=='return true' and files['/gps-host.lua']:find('/gps-agent.lua',1,true))
assert(not out:find('private-credential',1,true) and not out:find('one-time',1,true),'Credentials must never be printed')
real_print('GPS wizard passed: validated coordinates, host/startup setup, existing-file preservation, cancellation, wireless modem checks and stationary turtle tests')
