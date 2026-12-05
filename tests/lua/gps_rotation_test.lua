local config={server_url='http://fixture',credential='private',x=100,y=70,z=100,gps_setup_id=string.rep('a',32),gps_revision=0,gps_enabled=false,gps_layout={center={x=100,y=70,z=100},role='east',rotation=0}}
local files={['/gps-host.json']=config,['/gps-agent.lua']='-- installed',['/startup.lua']='preserved'}
local sent,queued,positions={},{},{}
fs={exists=function(p)return files[p]~=nil end,open=function(p,mode)
    if mode=='w' then return{write=function(v)files[p]=v end,close=function()end} end
    if files[p] then return{readAll=function()return files[p]end,close=function()end}end
end,move=function(a,b)assert(not files[b]);files[b]=files[a];files[a]=nil end,delete=function(p)files[p]=nil end}
textutils={serializeJSON=function(v)return v end,unserializeJSON=function(v)return v end}
os.epoch=function()return 1000 end;os.getComputerID=function()return 1 end;os.getComputerLabel=function()return 'GPS'end
os.queueEvent=function(...)queued[#queued+1]={...}end
os.pullEvent=function(filter)return coroutine.yield(filter)end
sleep=function()coroutine.yield()end
shell={run=function(_,_,x,y,z)positions[#positions+1]={x,y,z};coroutine.yield()end}
http={websocket=function()return{send=function(v)sent[#sent+1]=v end,receive=function()return coroutine.yield()end,close=function()end}end}
local hostPair,networkPair
local function resume(co,...)local ok,result=coroutine.resume(co,...);assert(ok,result);return result end
parallel={waitForAny=function(...)
    local f={...}
    if #f==2 then
        local pair={coroutine.create(f[1]),coroutine.create(f[2])}
        resume(pair[1]);local filter=resume(pair[2])
        if filter=='gps_configuration_changed' then hostPair=pair else networkPair=pair end
        coroutine.yield();return
    end
    local host,network=coroutine.create(f[1]),coroutine.create(f[2])
    resume(host);resume(network)
    assert(#positions==0,'Unconfirmed setup must not broadcast')
    local command={message='gps_config',data={setup_id=config.gps_setup_id,revision=1,layout={center={x=100,y=70,z=100},role='east',rotation=90},position={x=100,y=70,z=108}}}
    resume(networkPair[1],command)
    assert(files['/gps-host.json'].z==108 and files['/gps-host.json'].credential=='private')
    assert(sent[#sent].message=='gps_config_result' and sent[#sent].data.revision==1)
    resume(hostPair[2],table.unpack(queued[1]));resume(host)
    assert(#positions==1 and positions[1][1]=='100' and positions[1][3]=='108','Confirmed coordinates restart broadcasting')
    resume(networkPair[1],command)
    assert(#queued==1,'Duplicate config only acknowledges; no additional restart')
    command.data={setup_id=string.rep('b',32),revision=2}
    resume(networkPair[1],command)
    assert(#queued==1 and files['/startup.lua']=='preserved','Wrong setup cannot change configuration')
end}
dofile('computers/installer/gps-agent.lua')
print('GPS rotation passed: deferred broadcasting, persisted coordinates, restart, acknowledgements, deduplication and setup fencing')
