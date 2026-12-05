-- CC-style event filtering: websocket events are not replayed to a coroutine
-- which was waiting for a manual movement-completion event when they arrived.
package.path = "computers/main/?.lua;" .. package.path
local now, connections, completed, acknowledgements_during_movement = 0, 0, 0, 0
local executing, acknowledge = false, true
local events, warnings = {}, {}
local block_times, throttled_at = {}, nil
local scan_result
local url = "ws://fixture/computer/ws"
local function emit(...) events[#events+1]={...} end
os.epoch=function() return now end
os.time=function() return 12 end
os.getComputerLabel=function() return "Fixture" end
os.getComputerID=function() return 1 end
os.pullEvent=function(filter) return coroutine.yield(filter) end
sleep=function() os.pullEvent("timer") end
parallel={waitForAny=function(...)
    local children, filters = {}, {}
    for index,fn in ipairs({...}) do
        children[index]=coroutine.create(fn)
        local ok,filter=coroutine.resume(children[index]); assert(ok,filter);filters[index]=filter
    end
    while true do
        local event={coroutine.yield()}
        for index,child in ipairs(children) do
            if not filters[index] or filters[index]==event[1] then
                local ok,filter=coroutine.resume(child,table.unpack(event))
                if not ok then error(filter,0) end
                if coroutine.status(child)=="dead" then return end
                filters[index]=filter
            end
        end
    end
end}
textutils={serializeJSON=function(value)return value end,unserializeJSON=function(value)return value end}
fs={exists=function()return true end,open=function()return{readAll=function()return{credential="synthetic",device_id=1,server_url="http://fixture"}end,close=function()end}end}
package.loaded["controller/config"]={server_url="http://fixture",heartbeat_interval=5,heartbeat_timeout=20,reconnect_delay=2,block_queue_limit=128}
package.loaded["controller/logger"]={pending={},info=function()end,warning=function(message)warnings[#warnings+1]=message end,log=function(_,message)warnings[#warnings+1]=message end}
package.loaded["controller/positioning"]={get=function()return{x=0,y=63,z=0,direction="north"}end}
package.loaded["controller/filesystem"]={}
http={websocket=function()
    connections=connections+1
    return {
        send=function(packet)
            if packet.message=="register" then
                assert(packet.data.stationary_scan == 1)
                assert(packet.data.stationary_scan_runs == 1)
                emit("websocket_message",url,{message="registered",limits={blocks_per_minute=30000,logs_per_minute=120}})
            end
            if packet.message=="stationary_scan_result" then scan_result=packet.data end
            if packet.message=="block" then
                block_times[#block_times+1]=now
                if not throttled_at then
                    assert(executing,"Backoff must arrive while manual execution is waiting")
                    throttled_at=now
                    emit("websocket_message",url,{message="throttled",data={kind="block",retry_after=6,limit="blocks-org"}})
                end
            end
            if packet.message=="heartbeat" and acknowledge then
                if executing then acknowledgements_during_movement=acknowledgements_during_movement+1 end
                emit("websocket_message",url,{message="heartbeat"})
            end
        end,
        receive=function()
            while true do local _,target,message=os.pullEvent("websocket_message");if target==url then return message end end
        end,
        close=function()end,
    }
end}
local network=require("controller/websocket")
for x=1,100 do network.block('minecraft:stone',x,63,0) end
network.set_manual_handler(function(command)
    executing=true
    os.pullEvent("manual_done")
    executing=false;completed=completed+1
    return{request_id=command.request_id,status="ok"}
end)
network.set_stationary_scan_handler(function(command)
    os.pullEvent("geo_done")
    return { request_id = command.request_id, status = "missing" }
end)
local task=coroutine.create(network.run)
assert(coroutine.resume(task))
local function drain()
    while #events>0 do local event=table.remove(events,1);local ok,reason=coroutine.resume(task,table.unpack(event));assert(ok,reason) end
end
drain()
for index=1,40 do
    emit("websocket_message",url,{message="manual_control",data={request_id=string.format("%032x",index)}});drain()
    for _=1,4 do now=now+250;emit("timer",1);drain() end
    emit("manual_done");drain()
end
assert(connections==1 and completed==40,"Sustained manual movement must not lose the connection")
assert(acknowledgements_during_movement>=8,"Heartbeat acknowledgements must arrive while execution is blocked")
assert(package.loaded["controller/logger"].last_ack==now,"The independent listener must refresh heartbeat time")
assert(throttled_at and #block_times>5,"Uploads resume after the backoff")
for _,at in ipairs(block_times)do assert(at==throttled_at or at>=throttled_at+6000,"Backoff received during movement must stop subsequent upload batches")end
local backoff_logged=false
for _,message in ipairs(warnings)do if message:find('blocks-org',1,true)then backoff_logged=true end end
assert(backoff_logged,"Backoff diagnostics must include the rejected limit")
local scan_id = "a1111111111111111111111111111111"
emit("websocket_message", url, { message = "stationary_scan", data = { request_id = scan_id } }); drain()
for _ = 1, 24 do now = now + 250; emit("timer", 1); drain() end
assert(connections == 1 and not scan_result and package.loaded["controller/logger"].last_ack > now - 5000)
emit("geo_done"); drain()
assert(scan_result.request_id == scan_id and scan_result.status == "missing")
acknowledge=false
for _=1,90 do
    now=now+250
    emit("websocket_message","ws://unrelated/computer/ws",{message="heartbeat"});emit("timer",1);drain()
end
assert(connections>=2,"Genuinely missing heartbeats must still disconnect and retry")
local timed_out=false
for _,message in ipairs(warnings)do if message:find("Heartbeat timed out",1,true)then timed_out=true end end
assert(timed_out,"The heartbeat watchdog must remain enabled")
print("Manual heartbeat passed: ACKs received during 40 seconds of movement, unrelated sockets ignored, real timeout preserved")
