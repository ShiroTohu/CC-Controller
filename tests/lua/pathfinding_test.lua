-- lua tests/lua/pathfinding_test.lua
package.path = "computers/main/?.lua;" .. package.path
local planner = require("controller/pathfinding")
local function point(x, y, z) return { x = x, y = y, z = z } end
local cells = {}
for x = 0, 4 do
    for z = 0, 2 do cells[planner.key(point(x, 1, z))] = "air" end
end
cells["2,1,0"], cells["2,1,1"] = "minecraft:oak_log", "minecraft:oak_leaves"
local start, goal = point(0, 1, 0), point(4, 1, 0)
local route = assert(planner.path(cells, start, goal))
assert(#route == 8, "must take shortest known-air detour around a tree")
local previous = start
for _, step in ipairs(route) do
    assert(planner.distance(previous, step) == 1)
    assert(cells[planner.key(step)] == "air")
    previous = step
end
assert(planner.key(previous) == planner.key(goal))
assert(not planner.path(cells, start, point(100, 1, 0)), "unknown is not traversable")
cells["0,0,0"], cells["0,-1,0"] = "air", "air"
assert(#assert(planner.path(cells, start, point(0, -1, 0))) == 2, "supports vertical caves")
assert(#assert(planner.path(cells, start, start)) == 0)
local avoid = { ["0,1,0>1,1,0"] = true }
local alternate = assert(planner.path(cells, start, goal, avoid))
assert(planner.key(alternate[1]) ~= "1,1,0", "temporary blocked edges are avoided")
for z = 0, 2 do cells["2,1," .. z] = "minecraft:stone" end
assert(not planner.path(cells, start, goal), "unreachable target terminates")
local corridor = {}
for x = 0, 300 do corridor[x .. ",1,0"] = "air" end
local yielded = 0
assert(not planner.path(corridor, start, point(300, 1, 0), nil, function()
    yielded = yielded + 1; return false
end))
assert(yielded == 1, "long searches are cancellable and yield cooperatively")
local limits = { radius = 3, depth = 4, height = 2 }
assert(planner.inside(point(3, -3, 3), start, limits))
assert(not planner.inside(point(4, 1, 0), start, limits))
assert(not planner.inside(point(0, -64, 0), start, limits))
print("Lua pathfinding tests passed: A* detours, caves, unknown/blocked cells, cancellation and bounds")
