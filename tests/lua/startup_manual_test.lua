-- A remote movement must finish in the independent worker even if its socket receiver dies.
package.path = "computers/main/?.lua;" .. package.path
local program_handler, program_state, manual_handler, scan_handler
local connection, now, calls, recorded = 1, 1000, 0, 0
local queued, results = {}, {}
local logger = { draw=function() end, scroll=function() end, info=function() end, warning=function() end,
    error=function(reason) error(reason,0) end }
local network = {
    has_credentials=function() return true end, connected=function() return connection ~= nil end,
    connection_token=function() return connection end, close=function() connection=nil end,
    set_program_handler=function(handler,status) program_handler,program_state=handler,status end,
    set_manual_handler=function(handler) manual_handler=handler end,
    set_mining_handlers=function() end,
    set_building_handlers=function() end,
    set_stationary_scan_handler=function(handler) scan_handler=handler end,
    run=function() while true do local _,command=os.pullEvent("remote_manual"); results[#results+1]=manual_handler(command) end end,
}
package.loaded["controller/turtle"]={logger=logger,network=network,position={get=function()return{x=0,y=63,z=0}end}}
package.loaded["controller/update"]={run=function()while true do os.pullEvent("update")end end}
package.loaded["controller/server_exploration"]={run=function(stop)while not stop()do os.pullEvent("scan_step")end end}
local scans = 0
package.loaded["controller/stationary_scan"] = { new = function()
    return function(command, alive)
        local status = "expired"
        if alive() then
            scans = scans + 1
            os.pullEvent("geo_complete")
            if alive() then status = "ok" end
        end
        return { request_id = command.request_id, status = status }
    end
end }
turtle={forward=function()calls=calls+1;os.pullEvent("move_completed");recorded=recorded+1;return true end}
fs={exists=function() return false end}
keys={w=1,s=2,a=3,d=4,space=5,leftShift=6,pageUp=7,pageDown=8,["end"]=9,x=10,q=11,r=12,e=13}
os.epoch=function()return now end
os.startTimer=function()return 1 end
os.queueEvent=function(...)queued[#queued+1]={...}end
os.pullEvent=function(filter)while true do local event={coroutine.yield()};if not filter or event[1]==filter then return table.unpack(event)end end end
local sequence=0
local function command(action,token)
    sequence=sequence+1
    return {request_id=string.format("%032x",sequence),session_id=string.rep(token or "a",32),action=action,expires_at_ms=now+2000,lease_expires_at_ms=now+15000}
end
parallel={waitForAny=function(...)
    local tasks={}
    for i,fn in ipairs({...})do tasks[i]=coroutine.create(fn);assert(coroutine.resume(tasks[i]))end
    local scan_waiter, scan_result
    local function send(...)
        for i=1,4 do if tasks[i] then local ok,reason=coroutine.resume(tasks[i],...);assert(ok,reason)end end
        if scan_waiter and coroutine.status(scan_waiter) ~= "dead" then
            assert(coroutine.resume(scan_waiter, ...))
        end
    end
    local function drain()while #queued>0 do send(table.unpack(table.remove(queued,1)))end end
    assert(program_handler("start")=="accepted");drain()
    assert(program_handler('update')=='busy','Updates must not interrupt exploration')
    send("remote_manual",command("begin"))
    assert(results[#results].status=="busy","Manual begin must not preempt the scanner")
    assert(scan_handler({ request_id = "exploring" }).status == "busy" and scans == 0)
    assert(program_handler("pause")=="pausing" and program_state()=="pausing")
    send("scan_step");drain()
    assert(program_state()=="idle","Pause completes at the scanner's safe boundary")
    send("remote_manual",command("begin"))
    assert(results[#results].status=="ready" and program_state()=="manual")
    assert(program_handler('update')=='busy','Updates must not interrupt manual control')
    assert(program_handler("start")=="busy","Manual ownership blocks program starts")
    assert(scan_handler({ request_id = "manual" }).status == "busy" and scans == 0)
    send("remote_manual",command("forward"));drain()
    assert(calls==1 and recorded==0,"Current movement is still awaiting the turtle API result")
    tasks[1]=nil;connection=nil -- The nested socket receiver goes away, but the worker remains.
    assert(program_state()=="busy" and program_handler("start")=="busy")
    send("move_completed");drain()
    assert(calls==1 and recorded==1 and program_state()=="idle","Worker must finish and record the movement after disconnect")
    connection=2;tasks[1]=coroutine.create(network.run);assert(coroutine.resume(tasks[1]))
    send("remote_manual",command("begin","b"))
    assert(results[#results].status=="ready")
    send("remote_manual",command("forward","b"))
    connection=3 -- Replacement before the worker starts must cancel, not move.
    drain()
    assert(calls==1 and recorded==1 and program_state()=="idle","Queued manual movement must be fenced by connection identity")
    send("remote_manual",command("begin","c"))
    assert(results[#results].status=="ready")
    local geo = {
        request_id = "lease-scan", full = true, session_id = string.rep("c", 32),
        lease_expires_at_ms = now + 15000,
    }
    geo.session_id = string.rep("b", 32)
    assert(scan_handler(geo).status == "expired", "A scan must use the current manual session")
    geo.session_id = string.rep("c", 32)
    geo.full = false
    assert(scan_handler(geo).status == "expired", "Search scans cannot use a manual session")
    geo.full = true
    now = now + 14000
    geo.lease_expires_at_ms, geo.expires_at_ms = now + 15000, now + 10000
    scan_waiter = coroutine.create(function() scan_result = scan_handler(geo) end)
    assert(coroutine.resume(scan_waiter))
    drain()
    assert(scans == 1 and program_state() == "manual")
    send("remote_manual", command("forward", "c")); drain()
    assert(results[#results].status == "busy" and calls == 1, "Movement cannot overlap a manual scan")
    now = now + 2000
    send("geo_complete"); drain()
    assert(scan_result.status == "ok" and program_state() == "manual", "A scan keeps the manual lease alive")
    send("remote_manual",command("end","c"))
    assert(results[#results].status=="released" and program_state()=="idle")
    local installs,reboots=0,0
    local previous_loadfile=loadfile
    loadfile=function(path,_,env)
        assert(path=='/update.lua' and env==_ENV)
        return function()installs=installs+1;return true end
    end
    os.reboot=function()reboots=reboots+1 end
    assert(program_handler('update')=='accepted');drain()
    assert(installs==1 and reboots==1,'Accepted update installs in the worker then reboots')
    assert(program_handler('update')=='accepted');connection=4;drain()
    assert(installs==1 and reboots==1,'Connection replacement cancels an update before installation')
    loadfile=previous_loadfile

    scan_waiter = coroutine.create(function() scan_result = scan_handler({ request_id = "live" }) end)
    assert(coroutine.resume(scan_waiter))
    drain()
    assert(scans == 2 and program_handler("start") == "busy")
    send("key", keys.w); drain()
    send("remote_manual", command("begin", "d"))
    assert(results[#results].status == "busy" and calls == 1, "Stationary scan holds the action worker")
    send("geo_complete"); drain()
    assert(scan_result.status == "ok")

    scan_waiter = coroutine.create(function() scan_result = scan_handler({ request_id = "stale" }) end)
    assert(coroutine.resume(scan_waiter))
    connection = 5; drain()
    assert(scan_result.status == "expired" and scans == 2)
end}
dofile("computers/main/startup.lua")
print("Lua startup manual passed: safe scanner handoff, exclusive worker, and movement completion after socket loss")
