local sent, hosting, closed = {}, 0, 0
local now=0
local config={server_url='http://fixture',credential='private',x=100,y=70,z=100}
fs={open=function(path)return{readAll=function()return path=='/gps-agent.lua' and '-- installed' or config end,close=function()end}end}
textutils={unserializeJSON=function(x)return x end,serializeJSON=function(x)return x end}
os.epoch=function()return now end
os.getComputerLabel=function()return'GPS north'end
os.getComputerID=function()return 12 end
sleep=function()coroutine.yield()end
shell={run=function(program,mode,x,y,z)assert(program=='gps' and mode=='host' and x=='100' and y=='70' and z=='100');hosting=hosting+1;coroutine.yield()end}
http={websocket=function(url,headers)
    assert(url=='ws://fixture/computer/ws' and headers.Authorization=='Bearer private')
    return{send=function(packet)sent[#sent+1]=packet end,receive=function()return coroutine.yield()end,close=function()closed=closed+1 end}
end}
local nested=false
parallel={waitForAny=function(receiver,sender)
    if not nested then
        nested=true
        local h,p=coroutine.create(receiver),coroutine.create(sender)
        assert(coroutine.resume(h));assert(coroutine.resume(p))
        return
    end
    local r,s=coroutine.create(receiver),coroutine.create(sender)
    assert(coroutine.resume(r));assert(coroutine.resume(s))
    for _=1,4 do now=now+5000;assert(coroutine.resume(s));assert(coroutine.resume(r,{message='heartbeat'}))end
end}
dofile('computers/installer/gps-agent.lua')
assert(hosting==1 and sent[1].message=='register' and sent[1].data.type=='gps')
assert(#sent==5 and sent[5].message=='heartbeat' and closed==1)
print('GPS agent passed: broadcasting runs alongside authenticated GPS registration/heartbeats')
