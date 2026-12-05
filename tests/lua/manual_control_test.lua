package.path = "computers/main/?.lua;" .. package.path
local now, connection, available, calls = 1000, 1, true, {}
local corrections, inspections = 0, 0
local manual = require("controller/manual").new({
    now=function() return now end, connection=function() return connection end,
    available=function() return available end,
    pose=function() return {x=0,y=63,z=0,direction='north'} end,
    inspect=function() inspections=inspections+1;return {{x=0,y=63,z=-1,name='minecraft:stone'}} end,
    execute=function(action) calls[#calls+1]=action; return action ~= "back", "Movement obstructed" end,
    correct=function(position) if not position or position.x ~= 12 then return false, "Invalid correction" end; corrections=corrections+1; return true end,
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
local scan=command('inspect')
local surveyed=manual.handle(scan)
assert(surveyed.status=='ok' and surveyed.position.direction=='north' and surveyed.observations[1].name=='minecraft:stone')
assert(manual.handle(scan)==surveyed and inspections==1 and #calls==2,'Scanning must be idempotent and never move')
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
assert(manual.handle(command("begin")).status=="ready")
local correction=command("calibrate"); correction.position={x=12,y=64,z=-4,direction="east"}
available=false
assert(manual.handle(correction).status=="busy" and corrections==0)
available=true
correction=command("calibrate"); correction.position={x=12,y=64,z=-4,direction="east"}
local movements=#calls
assert(manual.handle(correction).status=="ok" and corrections==1 and #calls==movements)
assert(manual.handle(correction).status=="ok" and corrections==1,"Duplicate corrections must not write twice")
assert(manual.handle(command("calibrate")).status=="error")
assert(manual.handle(command("end")).status=="released")
assert(manual.handle(command("forward")).status=="expired")
print("Lua manual control passed: idle handoff, allowlist, deduplication, expiry, connection fencing and release")
