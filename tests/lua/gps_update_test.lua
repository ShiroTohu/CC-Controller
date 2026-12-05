local real_print=print
local function run(source, fail_move, existing_backup)
    local config={server_url='http://fixture',credential='private',x=100,y=70,z=100}
    local files={['/gps-host.json']=config,['/gps-agent.lua']='-- old',['/startup.lua']='startup',['/gps-host.lua']='launcher'}
    if existing_backup then files['/gps-agent.lua.backup']='user backup' end
    local sent,queued,reboots,hosts={},{},0,0
    local now=1000
    print=function()end
    os.epoch=function()return now end;os.getComputerLabel=function()return'GPS'end;os.getComputerID=function()return 2 end
    os.reboot=function()reboots=reboots+1 end
    os.queueEvent=function(...)queued[#queued+1]={...} end
    os.pullEvent=function(filter)return coroutine.yield(filter)end
    sleep=function()coroutine.yield()end
    fs={exists=function(path)return files[path]~=nil end,
        open=function(path,mode)
            if mode=='w' then return{write=function(value)files[path]=value end,close=function()end} end
            if files[path] then return{readAll=function()return files[path]end,close=function()end} end
        end,
        move=function(a,b)if fail_move and a=='/gps-agent.lua.update' then error('disk failure')end;assert(not files[b]);files[b]=files[a];files[a]=nil end,
        delete=function(path)files[path]=nil end}
    textutils={serializeJSON=function(x)return x end,unserializeJSON=function(x)return x end}
    shell={run=function()hosts=hosts+1;coroutine.yield()end}
    http={get=function()return{getResponseCode=function()return 200 end,readAll=function()return source end,close=function()end}end,
        websocket=function()return{send=function(packet)sent[#sent+1]=packet end,receive=function()return coroutine.yield()end,close=function()end}end}
    local receiver,sender
    parallel={waitForAny=function(...)
        local f={...}
        if #f==2 then
            receiver,sender=coroutine.create(f[1]),coroutine.create(f[2]);assert(coroutine.resume(receiver));assert(coroutine.resume(sender));coroutine.yield();return
        end
        local host,network,checker,worker=coroutine.create(f[1]),coroutine.create(f[2]),coroutine.create(f[3]),coroutine.create(f[4])
        assert(coroutine.resume(host));assert(coroutine.resume(worker));assert(coroutine.resume(checker));assert(coroutine.resume(network))
        assert(sent[1].data.type=='gps' and sent[1].data.update_control==1 and sent[1].data.program_control==1)
        local id=string.rep('a',32)
        local command={message='program_control',data={request_id=id,program='controller',action='update',expires_at_ms=now+5000}}
        assert(coroutine.resume(receiver,command));assert(sent[#sent].data.status=='accepted')
        assert(coroutine.resume(receiver,command));assert(#queued==1,'Duplicate request must not install twice')
        assert(coroutine.resume(worker,table.unpack(queued[1])))
        assert(hosts==1,'Updater must not restart the GPS broadcaster before reboot')
    end}
    dofile('computers/installer/gps-agent.lua')
    assert(files['/gps-host.json']==config and files['/startup.lua']=='startup' and files['/gps-host.lua']=='launcher','Identity, coordinates and startup must be preserved')
    print=real_print
    return files,reboots
end
local files,reboots=run('return true')
assert(files['/gps-agent.lua']=='return true' and reboots==1 and not files['/gps-agent.lua.backup'])
files,reboots=run('not valid lua !');assert(files['/gps-agent.lua']=='-- old' and reboots==0)
files,reboots=run('return true',true);assert(files['/gps-agent.lua']=='-- old' and reboots==0,'Failed replacement must restore the old agent')
files,reboots=run('return true',false,true);assert(files['/gps-agent.lua.backup']=='user backup' and files['/gps-agent.lua']=='-- old' and reboots==0)
real_print('GPS updates passed: authenticated command, deduplication, staged replacement, rollback, existing-backup protection and state preservation')
