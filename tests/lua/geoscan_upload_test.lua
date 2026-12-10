-- Deterministic background HTTP/WebSocket simulation; no network or disk access.
package.path = "computers/main/?.lua;" .. package.path
local function fixture()
    local f = {now=0,uploads={},planner_calls={},logs={},closed=0}
    local incoming, payloads, serial = {}, {}, 0
    local credentials={credential="fixture-secret",device_id=81,server_url="http://fixture"}
    os.epoch=function() return f.now end
    os.time=function() return 12 end
    os.getComputerID=function() return 81 end
    os.getComputerLabel=function() return "fixture" end
    os.pullEvent=function() return coroutine.yield() end
    sleep=function() coroutine.yield() end
    parallel={waitForAny=function(...)
        local tasks={}
        for _,fn in ipairs({...}) do tasks[#tasks+1]=coroutine.create(fn) end
        while true do
            for _,task in ipairs(tasks) do
                local ok,err=coroutine.resume(task); assert(ok,err)
                if coroutine.status(task)=="dead" then return end
            end
            coroutine.yield()
        end
    end}
    fs={exists=function() return true end,open=function()
        return {readAll=function() return "credentials" end,close=function() end}
    end}
    textutils={
        serializeJSON=function(value) return value end,
        unserializeJSON=function(raw)
            if type(raw)=="table" then return raw end
            if raw=="credentials" then return credentials end
            if raw=="invalid-json" then error("Invalid JSON") end
            return payloads[raw]
        end,
    }
    package.loaded["controller/config"]={
        server_url="http://fixture",reconnect_delay=2,heartbeat_interval=5,heartbeat_timeout=1000,
    }
    local logger = {pending={}}
    function logger.log(level, message)
        f.logs[#f.logs+1]={level=level,message=message}
    end
    for _,level in ipairs({"info","warning"}) do
        logger[level]=function(message) logger.log(level,message) end
    end
    package.loaded["controller/logger"]=logger
    package.loaded["controller/positioning"]={get=function() return {x=0,y=63,z=0,direction="north"} end}
    package.loaded["controller/filesystem"]={}
    package.loaded["controller/equipment"]={locks=function() end}
    http={
        websocket=function()
            return {
                send=function(packet)
                    if packet.message=="register" then incoming[#incoming+1]={message="registered"} end
                    if packet.message=="heartbeat" then incoming[#incoming+1]={message="heartbeat"} end
                    if packet.message=="stationary_scan_result" then f.scan_receipt=packet.data end
                end,
                receive=function()
                    while #incoming==0 do coroutine.yield() end
                    return table.remove(incoming,1)
                end,
                close=function() end,
            }
        end,
        post=function(request)
            local outcome
            if request.url:match("/scan$") or request.url:match("/manual%-scan$") then
                f.uploads[#f.uploads+1]={at=f.now,body=request.body,url=request.url}
                outcome=f.upload and f.upload(#f.uploads,request.body) or {body={accepted=#request.body.observations}}
            else
                f.planner_calls[#f.planner_calls+1]=request.body
                outcome={body=f.planner and f.planner(request.body)
                    or {run=request.body.run,sequence=request.body.sequence,status="paused"}}
            end
            if outcome.throw then error(outcome.throw,0) end
            if outcome.network then return nil,outcome.network end
            serial=serial+1
            local token="reply"..serial
            payloads[token]=outcome.body
            local response={
                getResponseCode=function() return outcome.status or 200 end,
                getResponseHeaders=function() return {["Retry-After"]=tostring(outcome.retry_after or 6)} end,
                readAll=function()
                    if outcome.read_error then error(outcome.read_error,0) end
                    return outcome.raw or token
                end,
                close=function() f.closed=f.closed+1 end,
            }
            if (outcome.status or 200)>=400 then return nil,"HTTP error",response end
            return response
        end,
    }
    package.loaded["controller/websocket"]=nil
    f.network=require("controller/websocket")
    f.task=coroutine.create(f.network.run)
    assert(coroutine.resume(f.task))
    assert(f.network.connected())
    function f.receive(message, data)
        incoming[#incoming + 1] = {message=message,data=data}
    end
    function f.tick(count)
        for _=1,count or 1 do
            f.now=f.now+250
            local ok,err=coroutine.resume(f.task); assert(ok,err)
        end
    end
    function f.until_count(count)
        for _=1,200 do
            f.tick()
            if #f.uploads>=count then return end
        end
        error("Upload did not run")
    end
    function f.queue(run,center,count,command_id)
        local rows={}
        for i=1,count or 2 do rows[i]={x=center+i,y=63,z=0,name="minecraft:stone"} end
        f.network.queue_geoscan(run,{
            center={x=center,y=63,z=0},radius=16,rows=rows,command_id=command_id,
        })
    end
    function f.has(level,text)
        for _,entry in ipairs(f.logs) do
            if entry.level==level and entry.message:find(text,1,true) then return true end
        end
        return false
    end
    return f
end

for _,case in ipairs({
    {outcome={network="Connection refused"},message="Exploration server unavailable: Connection refused"},
    {outcome={throw="Network access denied"},message="Cannot contact exploration server: Network access denied"},
    {outcome={status=503,body={detail="Restarting"}},message="HTTP 503: Restarting"},
    {outcome={body={accepted=0}},message="HTTP 200: Invalid acknowledgement"},
    {outcome={body={accepted=99}},message="HTTP 200: Invalid acknowledgement"},
    {outcome={body={accepted=1.5}},message="HTTP 200: Invalid acknowledgement"},
    {outcome={raw="invalid-json"},message="HTTP 200: Invalid acknowledgement"},
    {outcome={raw=string.rep("x",16385)},message="HTTP 200: Oversized planner response"},
    {outcome={read_error="Connection closed during read"},message="HTTP 200: Cannot read exploration server response"},
    {outcome={status=503,body={error="not a structured error"}},message="HTTP 503: Server rejected the request"},
}) do
    local f=fixture()
    f.upload=function() return case.outcome end
    f.queue("run",0)
    f.until_count(3)
    f.tick(30)
    assert(#f.uploads==3 and f.has("warning","Geo Scanner upload stopped: "..case.message),case.message)
    assert(f.has("warning","committed planner coverage is unchanged"))
    assert(f.uploads[2].at-f.uploads[1].at>=2000 and f.uploads[3].at-f.uploads[2].at>=2000)
    for _,upload in ipairs(f.uploads) do assert(upload.body.observations[1].x==1,"Retry the same unacknowledged rows") end
    assert(f.network.connected(),"Background HTTP failure must not tear down the live planner connection")
    if not case.outcome.network and not case.outcome.throw then assert(f.closed==3,"Close rejected/unreadable responses") end
end

for _,status in ipairs({302,400,409,422}) do
    local f=fixture()
    f.upload=function() return {status=status,body={detail="Rejected fixture"}} end
    f.queue("run",0); f.until_count(1); f.tick(30)
    assert(#f.uploads==1 and f.has("warning","HTTP "..status..": Rejected fixture"))
end
local superseded=fixture()
superseded.upload=function() return {status=409,body={detail="Geo Scanner upload no longer belongs to this exploration run"}} end
superseded.queue("old",0); superseded.until_count(1); superseded.tick(30)
assert(#superseded.uploads==1 and superseded.has("info","superseded/new run"))
assert(not superseded.has("warning","Geo Scanner upload stopped"))

local limited=fixture()
limited.upload=function(index) return index==1 and {status=429,body={detail="Limited"},retry_after=6}
    or {body={accepted=1}} end
limited.queue("run",0,3); limited.until_count(1)
limited.queue("run",16,2,0)
limited.tick(20)
assert(#limited.uploads==1 and limited.has("info","Geo Scanner upload waiting: HTTP 429"))
limited.until_count(3); limited.tick(10)
assert(#limited.uploads==3 and limited.uploads[2].at>=limited.uploads[1].at+6000)
assert(limited.uploads[2].body.observations[1].x==17 and limited.uploads[3].body.observations[1].x==18)
assert(limited.uploads[1].body.command_id == nil)
assert(limited.uploads[2].body.command_id == 0 and limited.uploads[3].body.command_id == 0)
assert(not limited.has("warning","Geo Scanner upload stopped"),"429 must not consume failure attempts")
for _,outcome in ipairs({
    {status=429,read_error="Connection closed during rate-limit response"},
    {status=429,raw=string.rep("x",16385)},
}) do
    local unreadable=fixture()
    unreadable.upload=function(index) return index==1 and outcome or {body={accepted=2}} end
    unreadable.queue("run",0); unreadable.until_count(2)
    assert(unreadable.uploads[2].at>=unreadable.uploads[1].at+2000)
    assert(unreadable.has("info","Geo Scanner upload waiting: HTTP 429") and unreadable.network.connected())
end

local redacted=fixture()
redacted.upload=function() return {status=422,body={detail="Rejected\nfixture-secret"}} end
redacted.queue("run",0); redacted.until_count(1)
assert(redacted.has("warning","Rejected <redacted>"))
for _,entry in ipairs(redacted.logs) do assert(not entry.message:find("fixture-secret",1,true)) end

local cancelled=fixture()
cancelled.upload=function()
    cancelled.network.exploration({op="start",run="new",sequence=0})
    return {status=503,body={detail="Old in-flight reply"}}
end
cancelled.queue("old",0); cancelled.until_count(1); cancelled.tick(30)
assert(#cancelled.uploads==1 and cancelled.has("info","cancelled: new exploration run"))
assert(not cancelled.has("warning","Geo Scanner upload stopped"),"Ignore intentionally replaced in-flight replies")

local manual = fixture()
local manual_id = string.rep("a", 32)
local center = {x=0,y=63,z=0}
local rows = {}
for index = 1, 66 do
    rows[index] = {x=1,y=60 + math.floor((index - 1) / 16),z=index % 16,name="minecraft:stone"}
end
manual.network.set_stationary_scan_handler(function(command)
    return {request_id=command.request_id,status="ok",radius=16}, {center=center,radius=16,rows=rows}
end)
manual.upload = function(_, batch)
    assert(manual.scan_receipt.request_id == manual_id, "Send the receipt before uploading observations")
    assert(batch.run == manual_id and batch.center == center and batch.radius == 16)
    return {body={accepted=#batch.observations}}
end
manual.receive("stationary_scan", {request_id=manual_id,full=true})
manual.until_count(2)
assert(manual.uploads[1].url:match("/manual%-scan$"))
assert(#manual.uploads[1].body.observations == 64 and #manual.uploads[2].body.observations == 2)
assert(not manual.network.geoscan_pending() and #manual.planner_calls == 0)

-- Exercise the real executor and HTTP transport together. A rejected background
-- /scan cannot undo acknowledged planner occupancy or prevent its next safe step.
local routed=fixture()
local current={x=0,y=63,z=0,direction="north"}
local moves=0
routed.planner=function(request)
    local reply={run=request.run,sequence=request.sequence,status="running"}
    if request.sequence==2 then reply.status="completed"; return reply end
    reply.command={id=request.sequence,kind=request.sequence==0 and "survey" or "move",
        expected={x=current.x,y=63,z=0,direction=current.direction},target={x=1,y=63,z=0},
        geo_route=true,geo_fuel=0}
    return reply
end
routed.upload=function() return {status=503,body={detail="Background unavailable"}} end
peripheral={
    getType=function(side) return side=="left" and "geoScanner" end,
    wrap=function() return {cost=function() return 0 end,scan=function() return {
        {x=0,y=0,z=0,name="computercraft:turtle_advanced"},
        {x=0,y=-1,z=0,name="minecraft:stone"},
    } end} end,
}
local bot={
    getFuelLevel=function() return 1000 end,
    inspect=function() return false,"Air" end,
    turnRight=function() assert(current.direction=="north"); current.direction="east"; return true end,
    turnLeft=function() error("No redundant inspection turns") end,
    forward=function() moves=moves+1; current.x=1; return true end,
    dig=function() error("Never dig") end,
}
local queue=routed.network.queue_geoscan
routed.network.queue_geoscan=function(run,snapshot)
    queue(run,snapshot)
    routed.until_count(3) -- Background failure while the route is still active.
end
require("controller/server_exploration").run(function() return false end,{
    turtle=bot,position={get=function() return {x=current.x,y=63,z=0,direction=current.direction} end},
    network=routed.network,config={planner={}},logger=package.loaded["controller/logger"],
    epoch=function() return routed.now end,sleep=function() routed.tick() end,
})
assert(moves==1 and #routed.planner_calls==3)
assert(routed.planner_calls[2].result.geo.occupied and routed.planner_calls[3].result.success)
assert(routed.has("warning","HTTP 503: Background unavailable"))
assert(routed.network.connected())
print("Geo upload diagnostics passed: HTTP/network/invalid replies, cancellation, backoff and independent committed routing")
