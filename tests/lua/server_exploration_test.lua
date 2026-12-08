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
    local logs = {}
    local current = {x=0,y=63,z=0,direction=options.direction or "north"}
    local now, moves, turns, calls, scans, suppressed, connected = 0, 0, 0, {}, {}, false, true
    local directions = {"north","east","south","west"}
    local offsets = {north={0,0,-1},east={1,0,0},south={0,0,1},west={-1,0,0}}
    local fuel = options.fuel or 1000
    local bot = {getFuelLevel=function() return fuel end}
    for name, shift in pairs({turnRight=1,turnLeft=-1}) do
        bot[name] = function()
            for i,direction in ipairs(directions) do if current.direction == direction then current.direction = directions[(i-1+shift)%4+1]; break end end
            turns = turns + 1
            now = now + 400; return true
        end
    end
    for _, name in ipairs({"inspect","inspectUp","inspectDown"}) do
        bot[name] = function()
            if options.world then
                local d = name == "inspect" and offsets[current.direction] or {0,name == "inspectUp" and 1 or -1,0}
                local block = options.world[(current.x+d[1])..","..(current.y+d[2])..","..(current.z+d[3])]
                return block ~= nil, block or "No block to inspect"
            end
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
            fuel = fuel - 1
            moves = moves + 1; now = now + 400
            if options.drift and moves == 1 then current.x = current.x + 4; return true, nil, true end
            if options.disconnect then connected = false end
            return true
        end
    end
    bot.dig = function() error("must never dig") end
    local services = { turtle=bot, position={get=function() return copy(current) end},
        config={planner={request_timeout=15,retries=3,geo_radius=options.geo_radius}},
        epoch=function() return now end, sleep=function(seconds) now = now + seconds*1000 end,
        logger={
            log=function(level,message,local_only) logs[#logs + 1] = {level,message,local_only} end,
            info=function(message) logs[#logs + 1] = {"info",message} end,
            warning=function(message) logs[#logs + 1] = {"warning",message} end,
        },
        store={load=function() return options.legacy end} }
    services.network = {
        identity=function() return "device:81" end, connected=function() return connected end,
        set_server_exploration=function(active) suppressed = active end,
        geoscan_pending=function() return options.geo_upload_pending end,
        queue_geoscan=function(run, snapshot)
            assert(calls[#calls].run == run)
            scans[#scans + 1] = snapshot
        end,
        exploration=function(request)
            calls[#calls + 1] = copy(request)
            if options.outage or (options.outage_after_move and moves > 0) then
                return nil, {message="Exploration server unavailable: Connection refused"}
            end
            if options.cancel_wait and request.op == "start" then
                return nil,{status=429,retry_after=2}
            end
            local reply = {run=request.run,sequence=request.sequence,status="running",reason="Exploring"}
            if request.op == "pause" then reply.status = "paused"; return reply end
            if request.op == "start" and options.legacy then reply.needs_import=true; return reply end
            if request.op == "import" and not request.final then return reply end
            if request.op == "step" then
                assert(request.result.command_id == request.sequence - 1)
                if request.result.geo then reply.geo_coverage = options.geo_coverage end
                if options.planner_stop then
                    reply.status, reply.reason = "completed", options.planner_stop
                    return reply
                end
                if moves >= (options.moves_needed or 1) or (options.solid and request.sequence >= 2) then
                    reply.status="completed"; return reply
                end
            end
            local kind = request.op == "step" and "move" or "survey"
            if options.extra_survey and request.sequence == 1 then kind = "survey" end
            if options.stop_before_move and kind == "move" then options.stopping = true end
            local target = {x=current.x + 1,y=63,z=0}
            if options.target then target = options.target(copy(current),moves) end
            if options.invalid then kind="lua" end
            if options.nonadjacent then target.x=10 end
            reply.command={id=request.sequence,kind=kind,expected=copy(current),target=target,
                geo_fuel=options.geo_fuel,geo_route=options.geo_route,scoped_geo=options.scoped_geo}
            if options.scoped then reply.command.scan_targets = options.scoped(copy(current), kind, target) end
            return reply
        end,
    }
    return { services=services, calls=calls, scans=scans, logs=logs, moves=function() return moves end,
        turns=function() return turns end, suppressed=function() return suppressed end, now=function() return now end }
end

local normal = simulation()
executor.run(function() return false end,normal.services)
assert(normal.moves() == 1 and not normal.suppressed())
assert(#normal.calls[2].result.observations == 6)
assert(not normal.calls[1].set_home)
assert(normal.calls[1].region_protocol == 1)
local scoped = simulation({geo_fuel=999,geo_route=true,scoped=function(current,kind,target)
    local at = kind == "move" and target or current
    return {{x=at.x+1,y=at.y,z=at.z}}
end})
executor.run(function() return false end, scoped.services)
assert(scoped.moves() == 1 and #scoped.scans == 0)
assert(#scoped.calls[2].result.observations == 1 and scoped.calls[2].result.observations[1].x == 1)
assert(#scoped.calls[3].result.observations == 1 and scoped.calls[3].result.observations[1].x == 2)
local transit = simulation({scoped=function() return {} end})
executor.run(function() return false end, transit.services)
assert(transit.moves() == 1 and #transit.scans == 0)
assert(not transit.calls[2].result.observations and not transit.calls[3].result.observations,
    "Transit and return instructions do not survey outside the region")
local scoped_blocked = simulation({solid=true,scoped=function(current)
    return {{x=current.x+1,y=current.y,z=current.z}}
end})
executor.run(function() return false end, scoped_blocked.services)
assert(scoped_blocked.moves() == 0)
assert(#scoped_blocked.calls[3].result.observations == 1 and
    scoped_blocked.calls[3].result.observations[1].name == "minecraft:oak_log")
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
local scoped_with_scanner = simulation({geo_fuel=999,geo_route=true,scoped=function() return {} end})
executor.run(function() return false end, scoped_with_scanner.services)
assert(scoped_with_scanner.moves() == 1 and #scoped_with_scanner.scans == 0,
    "Scoped jobs without scan authorization suppress even an equipped free Geo Scanner")
local original_scanner = peripheral.wrap
for _, complete in ipairs({true, false}) do
    peripheral.wrap = function() return {
        cost = function() return 0 end,
        scan = function()
            local blocks = {
                {x=1,y=0,z=0,name="minecraft:iron_ore"},
                {x=-1,y=0,z=0,name="minecraft:stone"},
            }
            if complete then blocks[#blocks+1] = {x=0,y=0,z=0,name="computercraft:turtle_advanced"} end
            return blocks
        end,
    } end
    local bounded = simulation({
        geo_fuel=0, geo_route=true, scoped_geo=true, geo_radius=1,
        geo_coverage="00004000", -- Radius-one bit 22: x=1, y=63, z=0.
        scoped=function() return {} end,
    })
    executor.run(function() return false end, bounded.services)
    assert(bounded.calls[2].result.geo.radius == 1)
    assert((bounded.calls[2].result.geo.occupied ~= nil) == complete)
    assert(#bounded.scans == 1 and bounded.scans[1].command_id == 0)
    assert(#bounded.scans[1].rows == 1 and bounded.scans[1].rows[1].name == "minecraft:iron_ore",
        "Queue only the Geo Scanner blocks inside the server's acknowledged scope")
end
peripheral.wrap = original_scanner
local uploading = simulation({geo_fuel=0, geo_route=true, scoped_geo=true, geo_upload_pending=true,
    scoped=function(current) return {{x=current.x+1,y=current.y,z=current.z}} end})
executor.run(function() return false end, uploading.services)
assert(uploading.moves() == 1 and #uploading.scans == 0)
assert(not uploading.calls[2].result.geo and #uploading.calls[2].result.observations == 1,
    "Use direct inspection while the previous scoped sweep is uploading")
local resurvey = simulation({geo_fuel=0,geo_route=true,extra_survey=true})
executor.run(function() return false end,resurvey.services)
assert(#resurvey.calls[3].result.observations == 6,
    "An explicit server survey inspects all neighbors when no new scan is available")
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

local sweeps = 0
local free_radius, paid_cost = 4, 50
peripheral.wrap = function() return {
    cost = function(radius) return radius <= free_radius and 0 or paid_cost end,
    scan = function(radius)
        sweeps = sweeps + 1
        return {
            {x=0,y=0,z=0,name="computercraft:turtle_advanced"},
            {x=0,y=-1,z=0,name="minecraft:oak_slab"},
            {x=1,y=0,z=-1,name="minecraft:oak_stairs"},
        }
    end,
} end
local free = simulation({geo_fuel=500,geo_route=true,stateful=true,extra_survey=true})
executor.run(function() return false end,free.services)
assert(sweeps == 1 and free.scans[1].radius == 4 and free.moves() == 1)
assert(#free.calls[3].result.observations == 6 and not free.calls[3].result.geo,
    "A survey within the last sweep verifies block state without rescanning covered terrain")
assert(free.calls[4].result.observations[1].state.shape == "inner_left")

free_radius, paid_cost = 0, 9
local paid_only = simulation({fuel=31,geo_fuel=9,geo_route=true,stateful=true})
executor.run(function() return false end,paid_only.services)
assert(sweeps == 1 and paid_only.moves() == 1 and paid_only.calls[2].fuel == 31 and paid_only.calls[3].fuel == 30)
assert(#paid_only.calls[2].result.observations == 6 and not paid_only.calls[2].result.geo,
    "If every sweep costs fuel, exploration still inspects its neighbors and moves")

local ready_at = 4999
peripheral.wrap = function() return {
    cost = function() return 0 end,
    getOperationCooldown = function() return ready_at end,
    scan = function() error("Must not scan while on cooldown") end,
} end
local cooling = simulation({fuel=31,geo_fuel=9,geo_route=true})
executor.run(function() return false end,cooling.services)
assert(cooling.moves() == 1 and cooling.now() < ready_at and #cooling.calls[2].result.observations == 6,
    "Exploration does not wait on scanner cooldown before inspecting or moving")

local low_fuel_reason = "Low fuel at home: have 22, need at least 23 to explore (20 kept in reserve). Refuel, then press R."
peripheral.wrap = function() return {
    cost = function() return 0 end,
    scan = function() return {
        {x=0,y=0,z=0,name="computercraft:turtle_advanced"},
        {x=0,y=-1,z=0,name="minecraft:stone"},
    } end,
} end
local low_fuel = simulation({fuel=22,geo_fuel=0,geo_route=true,planner_stop=low_fuel_reason})
executor.run(function() return false end,low_fuel.services)
assert(low_fuel.moves() == 0 and low_fuel.calls[#low_fuel.calls].op == "step")
assert(low_fuel.logs[#low_fuel.logs - 1][2]:find("Geo Scanner radius", 1, true))
local stop_log = low_fuel.logs[#low_fuel.logs]
assert(stop_log[2] == low_fuel_reason and stop_log[3] == true,
    "Show the planner reason last on the turtle without posting a duplicate to the website")

local observation = require("controller/block_observation")
for _, name in ipairs({
    "wheat", "oak_button", "stone_button", "wooden_button", "torch", "wall_torch",
    "soul_wall_torch", "redstone_torch", "redstone_torch_on", "redstone_torch_off",
    "unlit_redstone_torch", "oak_slab", "stone_stairs", "wooden_pressure_plate",
    "lever", "carrots", "potatoes", "beetroots", "nether_wart", "double_plant",
    "tallgrass", "tall_grass", "sunflower", "redstone_lamp_on", "daylight_detector_inverted",
    "water_cauldron", "oak_fence", "oak_wall_sign", "trapped_chest", "soul_lantern",
    "light", "respawn_anchor", "cave_vines_plant", "deepslate_redstone_ore", "red_candle_cake",
}) do assert(observation.scan_candidate("minecraft:"..name), name.." needs nearby verification") end
assert(not observation.scan_candidate("minecraft:stone") and not observation.scan_candidate(nil))
local world = {
    ["0,62,0"]={name="minecraft:wheat",state={age=3}},
    ["0,64,0"]={name="minecraft:stone_button",state={face="ceiling",facing="south",powered=true}},
    ["0,63,-1"]={name="minecraft:redstone_torch_off",state={facing="east",lit=false}},
    ["0,63,1"]={name="minecraft:wall_torch",state={facing="north"}},
    ["-1,63,0"]={name="minecraft:wooden_button",state={face="wall",facing="west",powered=false}},
    ["1,63,-1"]={name="minecraft:oak_pressure_plate",state={powered=true}},
    ["1,64,0"]={name="minecraft:wheat",state={age=7}},
    ["1,62,0"]={name="minecraft:oak_button",state={face="floor",facing="east",powered=false}},
    ["2,64,1"]={name="minecraft:wheat",state={age=7}}, -- Not adjacent: never inspect remotely.
}
for _, scanner_present in ipairs({false,true}) do
    for _, heading in ipairs({"north","east","south","west"}) do
        peripheral = scanner_present and {
            getType=function(side) return side == "left" and "geoScanner" end,
            wrap=function() return {
                cost=function() return 0 end,
                scan=function()
                    local rows={{x=0,y=0,z=0,name="computercraft:turtle_advanced"}}
                    for key, block in pairs(world) do
                        local x,y,z=key:match("([^,]+),([^,]+),([^,]+)")
                        rows[#rows+1]={x=tonumber(x),y=tonumber(y)-63,z=tonumber(z),name=block.name}
                    end
                    return rows
                end,
            } end,
        } or nil
        local checked = simulation({world=world,direction=heading,geo_fuel=0,geo_route=true})
        executor.run(function() return false end, checked.services)
        assert(checked.moves() == 1 and checked.calls[2].pose.direction == heading
            and checked.calls[3].pose.direction == "east", "Restore the incoming heading without leaving the route")
        local found = {}
        for _, request in ipairs(checked.calls) do
            for _, row in ipairs(request.result and request.result.observations or {}) do
                local key=row.x..","..row.y..","..row.z
                assert(key ~= "2,64,1", "Distant crops must not acquire invented state")
                local expected=world[key]
                if expected then
                    found[key]=true
                    for field,value in pairs(expected.state) do assert(row.state[field] == value) end
                    assert(row.direction == expected.state.facing)
                end
            end
        end
        for key in pairs(world) do if key ~= "2,64,1" then assert(found[key], key.." was not verified") end end
    end
end
-- Tiny scans, unavailable refreshes and incomplete replacements cannot justify
-- skipping neighbors outside the last trustworthy cube (including its corners).
for _, refresh in ipairs({"missing","incomplete","cooldown"}) do
    local scans = 0
    peripheral = {
        getType=function(side) return side == "left" and "geoScanner" end,
        wrap=function() return {
            cost=function() return 0 end,
            scan=function()
                scans=scans+1
                if scans > 1 and refresh ~= "incomplete" then return nil, refresh == "cooldown" and "cooldown" or "missing" end
                return scans > 1 and {{x=0,y=-1,z=0,name="minecraft:stone"}}
                    or {{x=0,y=0,z=0,name="computercraft:turtle_advanced"}}
            end,
        } end,
    }
    local edges=simulation({geo_fuel=0,geo_route=true,geo_radius=1,moves_needed=5})
    executor.run(function() return false end,edges.services)
    assert(not edges.calls[2].result.observations, "No redundant stone turns inside a complete scan")
    for index=3,#edges.calls do
        assert(#edges.calls[index].result.observations == 6, "Out-of-coverage steps need the bounded six-neighbor survey")
    end
    assert(edges.moves() == 5, "Scan refresh failures do not alter route movement")
end
local corner_scans=0
peripheral={
    getType=function(side) return side=="left" and "geoScanner" end,
    wrap=function() return {cost=function() return 0 end,scan=function()
        corner_scans=corner_scans+1
        if corner_scans>1 then return nil,"Scanner unavailable" end
        return {{x=0,y=0,z=0,name="computercraft:turtle_advanced"}}
    end} end,
}
local corner=simulation({
    geo_fuel=0,geo_route=true,geo_radius=4,moves_needed=8,
    world={["5,63,4"]={name="minecraft:wheat",state={age=5}}},
    target=function(current,moves)
        return {x=current.x+(moves%2==0 and 1 or 0),y=63,z=current.z+(moves%2==1 and 1 or 0)}
    end,
})
executor.run(function() return false end,corner.services)
local corner_wheat
for _,row in ipairs(corner.calls[#corner.calls].result.observations) do
    if row.x==5 and row.z==4 then corner_wheat=row end
end
assert(corner.moves()==8 and corner_wheat.state.age==5 and corner.calls[#corner.calls].pose.direction=="south",
    "Discover an unscanned crop beside a route corner and restore the route heading after refresh failure")
peripheral = nil
local outage = simulation({outage=true})
executor.run(function() return false end,outage.services)
assert(outage.moves() == 0 and not outage.suppressed(), "A full API outage must pause without moving")
local interrupted = simulation({outage_after_move=true,moves_needed=2})
executor.run(function() return false end,interrupted.services)
assert(interrupted.moves() == 1 and interrupted.calls[#interrupted.calls].op == "pause"
    and interrupted.calls[#interrupted.calls].result.command_id == 1,
    "An outage after movement preserves the pending result and never executes a second step")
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
assert(offline.logs[#offline.logs][2]:find("Lost the planner connection", 1, true))
local waiting = simulation({cancel_wait=true})
executor.run(function() return waiting.now() >= 500 end,waiting.services)
assert(waiting.moves() == 0 and not waiting.suppressed())
local stop_options = {stop_before_move=true}
local stopped = simulation(stop_options)
executor.run(function() return stop_options.stopping or false end,stopped.services)
assert(stopped.moves() == 0 and stopped.calls[#stopped.calls].op == "pause", "a command arriving after X must not execute")
assert(stopped.logs[#stopped.logs][2]:find("Stop requested", 1, true))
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
