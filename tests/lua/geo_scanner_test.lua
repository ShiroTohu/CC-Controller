package.path = "computers/main/?.lua;" .. package.path
local scanner = require("controller/geoscanner")
local scans, attached, available = {}, true, true
peripheral = {
    getType = function(side) return attached and side == "right" and "geo_scanner" or nil end,
    wrap = function()
        return {
            cost = function(radius)
                if radius > 15 then return nil, "Unsupported radius" end
                return radius > 8 and radius * 10 or 0
            end,
            scan = function(radius)
                scans[#scans + 1] = radius
                if not available then return nil, "Scanner on cooldown" end
                return {
                    { x=-2, y=-1, z=3, name="minecraft:diamond_ore", tags={"ore"} },
                    { x=-2, y=-1, z=3, name="minecraft:stone" }, -- duplicate
                    { x=1, y=0, z=0, name="minecraft:air" },
                    { x=0, y=0, z=0, name="computercraft:turtle_normal" },
                    { x=17, y=0, z=0, name="minecraft:stone" },
                    { x=1, y=-1, z=0, name="minecraft:dirt" },
                }
            end,
        }
    end,
}
local scan = scanner.new()
local first = scan({x=100,y=63,z=-100}, "unlimited", 0, 0)
assert(first.radius == 15 and #first.rows == 2)
assert(first.rows[1].name == "minecraft:dirt", "Upload the nearest blocks first")
assert(first.rows[2].x == 98 and first.rows[2].y == 62 and first.rows[2].z == -97)
assert(first.rows[2].name == "minecraft:diamond_ore" and not first.rows[2].tags)
assert(not first.occupied, "Out-of-volume data cannot be used to infer that omitted cells are empty")
for x = 101, 114 do assert(not scan({x=x,y=63,z=-100}, "unlimited", 0, x * 2000)) end
assert(#scans == 1, "Do not scan at every move or turn within the previous scan")
local second = scan({x=115,y=63,z=-100}, 300, 95, 240000)
assert(second.radius == 9, "Use the largest affordable radius without consuming the planner's reserve")
available = false
assert(not scan({x=125,y=63,z=-100}, 300, 0, 244000) and scans[3] == 8)
available = true
assert(not scan({x=126,y=63,z=-100}, 300, 0, 245000) and #scans == 3, "Respect retry spacing")
assert(scan({x=126,y=63,z=-100}, 300, 0, 246000).radius == 8)
attached = false
assert(not scan({x=180,y=63,z=-100}, 300, 0, 250000))

-- Advanced Peripherals 0.8 publishes the cost and remaining cooldown
-- through the scanBlocks operation in getConfiguration().
local cooldown = 6000
local radius_used
peripheral.getType = function(side) return side == "left" and "geo_scanner" or nil end
peripheral.wrap = function()
    return {
        getConfiguration = function()
            return { operations = { scanBlocks = {
                getCooldown = function() return cooldown end,
                getCost = function(radius) return radius end,
            } } }
        end,
        scanBlocks = function(radius)
            radius_used = radius
            return {
                { x=0, y=0, z=0, name="computercraft:turtle_advanced" },
                { x=0, y=1, z=-5, name="minecraft:copper_ore" },
            }
        end,
    }
end
local scan_new = scanner.new()
local origin = { x=0, y=63, z=0 }
assert(not scan_new(origin, 300, 80, 0) and not radius_used)
cooldown = 0
assert(not scan_new(origin, 300, 80, 5999) and not radius_used)
local modern = scan_new(origin, 300, 80, 6000)
assert(modern.rows[1].z == -5 and radius_used == 16 and #modern.occupied == 8986)
local offset = (16 * 33 + 17) * 33 + 11
local byte = math.floor(offset / 8) * 2 + 1
assert(tonumber(modern.occupied:sub(byte, byte + 1), 16) == 2 ^ (offset % 8))
print("Geo Scanner uses max supported/funded range, relative coordinates, distance and cooldown")
