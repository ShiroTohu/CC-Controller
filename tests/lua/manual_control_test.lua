package.path = "computers/main/?.lua;" .. package.path
local now, connection, available, calls = 1000, 1, true, {}
local manual = require("controller/manual").new({
    now=function() return now end, connection=function() return connection end,
    available=function() return available end,
    pose=function() return {x=0,y=63,z=0,direction='north'} end,
    execute=function(action) calls[#calls+1]=action; return action ~= "back", "Movement obstructed" end,
})
local sequence=0
local token=string.rep("a",32)
local function command(action,session)
    sequence=sequence+1
    return {request_id=string.format("%032x",sequence),session_id=session or token,action=action,expires_at_ms=now+2000,lease_expires_at_ms=now+15000}
end
available=false
assert(manual.handle(command("begin")).status=="busy" and not manual.active())
available=true
assert(manual.handle(command("begin")).status=="ready" and manual.active())
assert(manual.handle(command("begin",string.rep("b",32))).status=="busy")
assert(manual.handle(command("forward",string.rep("b",32))).status=="expired" and #calls==0)
local first=command("forward")
assert(manual.handle(first).status=="ok" and #calls==1)
assert(manual.handle(first).status=="ok" and #calls==1,"Duplicate delivery must not move twice")
assert(manual.handle(command("back")).status=="blocked" and #calls==2)
assert(manual.handle(command("dig")).status=="unsupported" and #calls==2)
available=false
assert(manual.handle(command("up")).status=="busy" and #calls==2)
available=true
local stale=command("forward"); stale.expires_at_ms=now-1
assert(manual.handle(stale).status=="expired" and #calls==2)
now=now+16000
assert(not manual.active() and manual.handle(command("forward")).status=="expired")
assert(manual.handle(command("begin")).status=="ready")
connection=2
assert(not manual.active(),"Replacement connections must invalidate control")
assert(manual.handle(command("begin")).status=="ready")
for _,action in ipairs({"turnLeft","turnRight","up","down"}) do assert(manual.handle(command(action)).status=="ok") end
assert(manual.handle(command("end")).status=="released" and not manual.active())
assert(manual.handle(command("forward")).status=="expired")
print("Lua manual control passed: idle handoff, allowlist, deduplication, expiry, connection fencing and release")
