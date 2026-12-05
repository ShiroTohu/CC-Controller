package.path = "computers/main/?.lua;" .. package.path
local saved = {x=0,y=63,z=0,direction=1}
local writes, fail = 0, false
fs = {exists=function() return true end,open=function(path,mode)
    assert(path=="position.json")
    if fail and mode=="w" then return nil,"Disk failure" end
    return {readAll=function() return saved end,write=function(value) saved=value; writes=writes+1 end,close=function() end}
end}
textutils = {serializeJSON=function(value) return value end,unserializeJSON=function(value) return value end}
local position=require("controller/positioning")
position.setup()
assert(position.correct({x=-12,y=70,z=42,direction="east"}))
assert(writes==1 and saved.direction==2 and position.get().x==-12 and position.get().direction=="east")
position.move("forward")
assert(position.get().x==-11 and position.get().z==42,"Next dead-reckoned movement uses corrected facing")
for _,invalid in ipairs({{x=1.5,y=64,z=0,direction="north"},{x=0,y=64,z=0,direction="up"},{x=30000001,y=64,z=0,direction="north"}}) do assert(not position.correct(invalid)) end
fail=true
assert(not pcall(position.correct,{x=99,y=64,z=99,direction="south"}))
assert(position.get().x==-11,"Failed save must not apply correction in memory")
print("Position correction passed: validation, persisted facing, dead reckoning and failed-save preservation")
