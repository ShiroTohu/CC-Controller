-- lua tests/lua/server_exploration_test.lua
package.path = "computers/main/?.lua;" .. package.path
local executor = require("controller/server_exploration")
os.getComputerID = function() return 81 end
local function copy(value)
    if type(value) ~= "table" then return value end
    local result = {}; for k,v in pairs(value) do result[k] = copy(v) end; return result
end
local function simulation(options)
    options = options or {}
    local current = {x=0,y=63,z=0,direction="north"}
    local now, moves, turns, calls, scans, suppressed, connected = 0, 0, 0, {}, {}, false, true
    local directions = {"north","east","south","west"}
    local offsets = {north={0,0,-1},east={1,0,0},south={0,0,1},west={-1,0,0}}
    local bot = {getFuelLevel=function() return 1000 end}
    for name, shift in pairs({turnRight=1,turnLeft=-1}) do
        bot[name] = function()
            for i,direction in ipairs(directions) do if current.direction == direction then current.direction = directions[(i-1+shift)%4+1]; break end end
            turns = turns + 1
            now = now + 400; return true
        end
    end
    for _, name in ipairs({"inspect","inspectUp","inspectDown"}) do
        bot[name] = function()
            if options.solid and name == "inspect" then return true,{name="minecraft:oak_log"} end
            if options.stateful and name == "inspectDown" and current.x == 0 then
                return true, {name="minecraft:oak_slab", state={type="top",waterlogged=false}}
            end
            if options.stateful and name == "inspect" and current.x == 1 and current.direction == "north" then
                return true, {name="minecraft:oak_stairs", state={facing="west",half="top",shape="inner_left"}}
            end
            if name == "inspectDown" then return true,{name="minecraft:stone"} end
            return false,"No block to inspect"
        end
    end
    for name, delta in pairs({forward=false,up={0,1,0},down={0,-1,0}}) do
        bot[name] = function()
            assert(not options.solid, "must not move into inspected obstacles")
            local d = delta or offsets[current.direction]
            current.x,current.y,current.z = current.x+d[1],current.y+d[2],current.z+d[3]
            moves = moves + 1; now = now + 400
            if options.drift and moves == 1 then current.x = current.x + 4; return true, nil, true end
            if options.disconnect then connected = false end
            return true
        end
    end
    bot.dig = function() error("must never dig") end
    local services = { turtle=bot, position={get=function() return copy(current) end},
        config={planner={request_timeout=15,retries=3}},
        epoch=function() return now end, sleep=function(seconds) now = now + seconds*1000 end,
        logger={info=function() end,warning=function() end},
        store={load=function() return options.legacy end} }
    services.network = {
        identity=function() return "device:81" end, connected=function() return connected end,
        set_server_exploration=function(active) suppressed = active end,
        queue_geoscan=function(run, snapshot)
            assert(calls[#calls].run == run)
            scans[#scans + 1] = snapshot
        end,
        exploration=function(request)
            calls[#calls + 1] = copy(request)
            if options.cancel_wait and request.op == "start" then
                return nil,{status=429,retry_after=2}
            end
            local reply = {run=request.run,sequence=request.sequence,status="running",reason="Exploring"}
            if request.op == "pause" then reply.status = "paused"; return reply end
            if request.op == "start" and options.legacy then reply.needs_import=true; return reply end
            if request.op == "import" and not request.final then return reply end
            if request.op == "step" then
                assert(request.result.command_id == request.sequence - 1)
                if moves >= (options.moves_needed or 1) or (options.solid and request.sequence >= 2) then
                    reply.status="completed"; return reply
                end
            end
            local kind = request.op == "step" and "move" or "survey"
            if options.stop_before_move and kind == "move" then options.stopping = true end
            local target = {x=current.x + 1,y=63,z=0}
            if options.invalid then kind="lua" end
            if options.nonadjacent then target.x=10 end
            reply.command={id=request.sequence,kind=kind,expected=copy(current),target=target,
                geo_fuel=options.geo_fuel,geo_route=options.geo_route}
            return reply
        end,
    }
    return { services=services, calls=calls, scans=scans, moves=function() return moves end,
        turns=function() return turns end, suppressed=function() return suppressed end, now=function() return now end }
end

local normal = simulation()
executor.run(function() return false end,normal.services)
assert(normal.moves() == 1 and not normal.suppressed())
assert(#normal.calls[2].result.observations == 6)
assert(not normal.calls[1].set_home)
local drift = simulation({drift=true,moves_needed=2})
executor.run(function() return false end,drift.services,true)
assert(drift.moves() == 2)
assert(drift.calls[1].set_home == true)
assert(drift.calls[3].op == "start" and drift.calls[3].run ~= drift.calls[1].run
    and drift.calls[3].sequence == 0 and drift.calls[3].pose.x == 5 and not drift.calls[3].set_home,
    "Discard the stale instruction and start a new run at the corrected pose")
peripheral = {
    getType = function(side) return side == "left" and "geoScanner" or nil end,
    wrap = function() return {
        cost = function() return 0 end,
        scan = function() return {
            { x=0, y=0, z=0, name="computercraft:turtle_advanced" },
            { x=0, y=2, z=0, name="minecraft:stone" },
        } end,
    } end,
}
local scanning = simulation({geo_fuel=0,geo_route=true,moves_needed=20})
executor.run(function() return false end,scanning.services)
assert(#scanning.scans == 2 and scanning.scans[1].center.x == 0 and scanning.scans[2].center.x == 16)
assert(scanning.turns() == 1, "Only turn east to move; do not spin to survey while using Geo Scanner")
assert(#scanning.calls[2].result.geo.occupied == 8986 and not scanning.calls[2].result.observations)
assert(not scanning.calls[3].result.geo and not scanning.calls[3].result.observations)
local blocked_scan = simulation({geo_fuel=0,geo_route=true,solid=true})
executor.run(function() return false end,blocked_scan.services)
assert(blocked_scan.moves() == 0 and blocked_scan.turns() == 1)
assert(blocked_scan.calls[3].result.observations[1].name == "minecraft:oak_log",
    "A real obstruction takes precedence over the scan and is reported without spinning")
local older_backend = simulation({geo_fuel=0})
executor.run(function() return false end,older_backend.services)
assert(#older_backend.calls[2].result.observations == 6 and not older_backend.calls[2].result.geo)
peripheral.wrap = function() return {
    cost = function() return 0 end,
    scan = function() return {
        {x=0,y=0,z=0,name="computercraft:turtle_advanced"},
        {x=0,y=-1,z=0,name="minecraft:oak_slab"},
        {x=1,y=0,z=-1,name="minecraft:oak_stairs"},
        {x=1,y=2,z=1,name="minecraft:oak_door"},
    } end,
} end
local verifying = simulation({geo_fuel=0,geo_route=true,stateful=true})
executor.run(function() return false end,verifying.services)
local slab = verifying.calls[2].result.observations[1]
assert(slab.y == 62 and slab.state.type == "top" and slab.state.waterlogged == false)
local stairs = verifying.calls[3].result.observations[1]
assert(stairs.x == 1 and stairs.z == -1 and stairs.direction == "west" and stairs.state.shape == "inner_left")
assert(verifying.calls[3].pose.direction == "east" and verifying.turns() == 3)
assert(not verifying.scans[1].rows[1].state and #verifying.scans[1].rows == 3,
    "Distant scan rows stay unverified; nearby inspection does not alter the scan")
peripheral = nil
local invalid = simulation({invalid=true})
executor.run(function() return false end,invalid.services)
assert(invalid.moves() == 0 and invalid.calls[#invalid.calls].op == "pause")
local distant = simulation({nonadjacent=true})
executor.run(function() return false end,distant.services)
assert(distant.moves() == 0)
local solid = simulation({solid=true})
executor.run(function() return false end,solid.services)
assert(solid.moves() == 0)
local offline = simulation({disconnect=true})
executor.run(function() return false end,offline.services)
assert(offline.moves() == 1 and offline.calls[#offline.calls].op == "pause", "disconnect must prevent the next action")
local waiting = simulation({cancel_wait=true})
executor.run(function() return waiting.now() >= 500 end,waiting.services)
assert(waiting.moves() == 0 and not waiting.suppressed())
local stop_options = {stop_before_move=true}
local stopped = simulation(stop_options)
executor.run(function() return stop_options.stopping or false end,stopped.services)
assert(stopped.moves() == 0 and stopped.calls[#stopped.calls].op == "pause", "a command arriving after X must not execute")
local old_config = simulation()
old_config.services.config = {}
executor.run(function() return false end,old_config.services)
assert(old_config.moves() == 1, "preserved configs without planner settings must remain usable")
local legacy = {version=1,scope="device:81",home={x=0,y=63,z=0},cells={},scanned={}}
for x=0,4096 do legacy.cells[x..",63,0"]="air"; legacy.scanned[x..",63,0"]=true end
local imported = simulation({legacy=legacy})
executor.run(function() return false end,imported.services)
local count=0
for _, request in ipairs(imported.calls) do
    if request.op == "import" then
        assert(not request.visits or #request.visits <= 128)
        count=count+(request.visits and #request.visits or 0)
    end
end
assert(count == 4097 and imported.moves() == 1, "must import and continue beyond the old cap")
assert(legacy.cells["4096,63,0"] == "air", "legacy checkpoint must remain untouched")
print("Lua server executor passed: one-step control, no digging, cancellation, disconnect, validation and bounded legacy import")
