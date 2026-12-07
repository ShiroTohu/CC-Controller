-- Drive the actual startup worker plus durable Build executor with mocked CC APIs.
package.path = "computers/main/?.lua;" .. package.path
local function copy(value)
    if type(value) ~= "table" then return value end
    local result = {}
    for key, child in pairs(value) do result[key] = copy(child) end
    return result
end
local files, queued = {}, {}
fs = {
    exists = function(path) return files[path] ~= nil end,
    delete = function(path) files[path] = nil end,
    move = function(source, target) files[target], files[source] = files[source], nil end,
    open = function(path) return {
        readAll = function() return copy(files[path]) end,
        write = function(value) files[path] = copy(value) end, close = function() end,
    } end,
}
textutils = { serializeJSON = copy, unserializeJSON = copy }
keys = { w=1,s=2,a=3,d=4,space=5,leftShift=6,pageUp=7,pageDown=8,["end"]=9,x=10,q=11,r=12,e=13,h=14 }
os.epoch = function() return 1000 end
os.startTimer = function() return 1 end
os.queueEvent = function(...) queued[#queued + 1] = {...} end
os.pullEvent = function(filter)
    while true do
        local event = {coroutine.yield()}
        if not filter or filter == event[1] then return table.unpack(event) end
    end
end
local connection, placed, world, selected = 1, 0, nil, 4
local pose = { x=-7,y=63,z=0,direction="north" }
local item = { name="minecraft:stone",count=2 }
turtle = {
    getFuelLevel = function() return 100 end,
    getItemCount = function(slot) return slot == 2 and item.count or 0 end,
    getItemDetail = function(slot) return slot == 2 and copy(item) or nil end,
    getSelectedSlot = function() return selected end,
    select = function(slot) selected = slot end,
    inspect = function()
        if world then return true, {name=world} end
        return false, "No block to inspect"
    end,
    place = function()
        placed = placed + 1
        os.pullEvent("native_complete")
        world, item.count = "minecraft:stone", item.count - 1
        return true
    end,
}
local tick, state, program, manual, status
local network = {
    connection_token = function() return connection end,
    connected = function() return connection ~= nil end,
    has_credentials = function() return true end,
    close = function() end,
    set_manual_handler = function(handler) manual = handler end,
    set_mining_handlers = function() end,
    set_building_handlers = function(t, s) tick, state = t, s end,
    set_stationary_scan_handler = function() end,
    set_program_handler = function(handler, getter) program, status = handler, getter end,
    run = function() while true do os.pullEvent("network") end end,
}
local suppression = false
local logger = {}
for _, method in ipairs({"draw","scroll","info","warning","error"}) do logger[method] = function() end end
package.loaded["controller/turtle"] = {
    network=network, logger=logger, position={get=function() return copy(pose) end},
    set_mining=function(value) suppression=value end,
}
package.loaded["controller/equipment"] = {
    locks=function() return {} end, reserve_mining=function() end,
}
package.loaded["controller/refuel"] = {ready=function() return false end}
package.loaded["controller/update"] = {run=function() while true do os.pullEvent("update") end end}
package.loaded["controller/stationary_scan"] = {new=function() return function() end end}
parallel = {waitForAny=function(...)
    local tasks = {}
    for _, fn in ipairs({...}) do
        local task = coroutine.create(fn)
        assert(coroutine.resume(task))
        tasks[#tasks+1] = task
    end
    local function send(...)
        for _, task in ipairs(tasks) do
            if coroutine.status(task) ~= "dead" then
                local ok, failure = coroutine.resume(task, ...)
                assert(ok, failure)
            end
        end
    end
    local function drain()
        while #queued > 0 do send(table.unpack(table.remove(queued, 1))) end
    end
    assert(tick().build_protocol == 1)
    local reservation = {
        job_id=3,job_token=string.rep("a",32),run_id=string.rep("b",32),
        loader_side="left",loader_item="controller:build",active=true,
    }
    state(reservation)
    local action = {
        job_id=3,job_token=reservation.job_token,run_id=reservation.run_id,
        sequence=1,action_token=string.rep("c",32),journal_id=tick().journal_id,
        kind="place",expected=copy(pose),target={x=-7,y=63,z=-1},
        block_type="minecraft:stone",expires_at_ms=2000,
    }
    state({table.unpack(reservation)}) -- malformed state must not run anything
    state(reservation)
    local prepared = copy(reservation); prepared.action = action
    state(prepared)
    assert(tick().receipt.action_token == action.action_token and placed == 0)
    action.execute = true
    state(prepared); drain()
    assert(placed == 1 and suppression and not tick().available)
    assert(program("start") == "busy" and program("update") == "busy")
    local result = manual({
        request_id=string.rep("d",32),session_id=string.rep("e",32),action="begin",
        expires_at_ms=2000,lease_expires_at_ms=15000,
    })
    assert(result.status == "busy", "Build owns the same movement worker")
    connection = 2 -- receiver replacement must not abandon an in-flight native call
    send("native_complete"); drain()
    assert(placed == 1 and not suppression and status() == "idle")
    assert(tick().result.status == "ok" and tick().result.observed == world)
    state(prepared); drain()
    assert(placed == 1, "Repeated execute after reconnect must not place twice")
end}
dofile("computers/main/startup.lua")
print("Startup Build: actual worker dispatch, exclusive control and native completion after disconnect passed")
