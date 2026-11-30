local real_print=print
local function run(options)
    local saved={};for _,name in ipairs({'fs','textutils','peripheral','gps','turtle','print','write','read'}) do saved[name]=_G[name] end
    local inputs=options.inputs or {'east'}
    local prompts,output,calls,writes={}, {},0,0
    local stored=options.saved
    fs={exists=function()return options.saved~=nil end,open=function(_,mode)
        return{readAll=function()return options.saved end,write=function(value)stored=value;writes=writes+1 end,close=function()end}
    end}
    textutils={serializeJSON=function(v)return v end,unserializeJSON=function(v)return v end}
    print=function(value)output[#output+1]=value end
    write=function(value)prompts[#prompts+1]=value end
    read=function()assert(#inputs>0,'Unexpected setup prompt');return table.remove(inputs,1)end
    peripheral={find=function(kind,filter)
        assert(kind=='modem')
        if options.modem=='none' then return nil end
        local modem={isWireless=function()return options.modem~='wired'end}
        if filter('left',modem) then return modem end
    end}
    gps={locate=function(timeout,debug)
        calls=calls+1;assert(timeout==5 and debug==false)
        if options.fail then error('GPS unavailable') end
        return table.unpack(options.fix or {})
    end}
    turtle=setmetatable({}, {__index=function()return function()error('Setup must never move or change equipment')end end})
    local module=assert(loadfile('computers/main/controller/positioning.lua'))()
    local ok,reason=pcall(module.setup)
    for _,name in ipairs({'fs','textutils','peripheral','gps','turtle','print','write','read'})do _G[name]=saved[name] end
    assert(ok,reason)
    return module.get(),calls,writes,table.concat(prompts),stored
end

for _,modem in ipairs({'wireless','ender'})do
    local pose,calls,writes,prompts,stored=run({modem=modem,fix={100.00001,70,-23.99999},inputs={'bad-facing','south'}})
    assert(pose.x==100 and pose.y==70 and pose.z==-24 and pose.direction=='south')
    assert(calls==1 and writes==1 and stored.direction==3)
    assert(not prompts:find('X:',1,true) and prompts:find('Facing',1,true),'GPS skips coordinates, not facing confirmation')
end
for _,options in ipairs({
    {modem='none'}, {modem='wired'}, {modem='wireless'}, {modem='wireless',fail=true},
    {modem='wireless',fix={1.5,70,3}}, {modem='wireless',fix={30000001,70,3}},
    {modem='wireless',fix={1,2049,3}}, {modem='wireless',fix={0/0,70,3}},
    {modem='wireless',fix={1,70}},
})do
    options.inputs={'12','64','-8','north'}
    local pose,calls,writes,prompts=run(options)
    assert(pose.x==12 and pose.y==64 and pose.z==-8 and pose.direction=='north' and writes==1)
    assert(prompts:find('X:',1,true),'Missing/invalid GPS fixes fall back to manual input')
    if options.modem=='none' or options.modem=='wired' then assert(calls==0,'No wireless modem: do not wait for GPS') end
end
local prior={x=7,y=65,z=9,direction=4}
local pose,calls,writes,prompts=run({saved=prior,modem='ender',fix={100,70,100},inputs={}})
assert(pose.x==7 and pose.direction=='west' and calls==0 and writes==0 and prompts=='','Saved coordinates and facing are never replaced by GPS')
real_print('GPS positioning passed: wireless/Ender discovery, stationary bounded fix, manual fallback, explicit facing and saved-position preservation')
