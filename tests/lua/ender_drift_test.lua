package.path = "computers/main/?.lua;" .. package.path
local advanced = "computercraft:wireless_modem_advanced"
local normal = "computercraft:wireless_modem_normal"
local position = { x=10, y=63, z=0, direction=2 }
local modem_checks, corrections, movements, selected, swaps = 0, 0, 0, 7, 0
local slots = { [2]={name=advanced,count=1,nbt="modem"} }
local sides = { right={name=normal,count=1}, left={name="advancedperipherals:geo_scanner",count=1} }
local locked, has_fix, blocked = false, true, false
local logs = {}
local function swap(side)
    swaps = swaps + 1
    slots[selected], sides[side] = sides[side], slots[selected]
    return true
end
settings = { get=function(key) return locked and key:match("right$") ~= nil end }
rs = { getSides=function() return {"bottom","top","back","front","right","left"} end }
fs = {
    exists=function(path) return path == "position.json" end,
    open=function() return {
        readAll=function() return position end,
        write=function(value) position = value end,
        close=function() end,
    } end,
}
textutils = { serializeJSON=function(value) return value end, unserializeJSON=function(value) return value end }
peripheral = { find=function(kind, filter)
    local modem = { isWireless=function() return true end }
    assert(kind == "modem" and filter("right", modem))
    return modem
end }
gps = { locate=function(timeout)
    assert(timeout == 5 and sides.right.name == advanced)
    assert(selected == 7, "Keep the selected inventory slot during GPS")
    modem_checks = modem_checks + 1
    if has_fix then return 20 + movements, 63, -10 end
    error("GPS interruption")
end }
local function translate()
    if blocked then return false, "Blocked" end
    movements = movements + 1
    return true
end
local function turn() return true end
local function inspect() return false end
turtle = {
    forward=translate, back=translate, up=translate, down=translate, turnLeft=turn, turnRight=turn,
    inspect=inspect, inspectUp=inspect, inspectDown=inspect,
    equipLeft=function() return swap("left") end, equipRight=function() return swap("right") end,
    getEquippedLeft=function() return sides.left end, getEquippedRight=function() return sides.right end,
    getItemDetail=function(slot) return slots[slot] end, getItemSpace=function() return 64 end,
    getSelectedSlot=function() return selected end, select=function(slot) selected=slot end,
}
package.loaded["controller/logger"] = {
    warning=function(text) logs[#logs + 1] = text end,
    debug=function() end,
}
package.loaded["controller/websocket"] = {
    position_corrected=function() corrections=corrections+1 end,
    position_changed=function() end,
    block=function() end,
}
os.epoch = function() return 1000 end
local controller = require("controller/turtle")
assert(modem_checks == 1 and corrections == 1 and controller.position.get().x == 20)
assert(sides.right.name == normal and slots[2].name == advanced and selected == 7)
assert(sides.left.name == "advancedperipherals:geo_scanner")
for _ = 1, 8 do turtle.turnRight() end
blocked = true
for _ = 1, 10 do assert(not turtle.forward()) end
blocked = false
for _ = 1, 63 do assert(turtle.forward()) end
assert(modem_checks == 1, "Count successful translations only")
local ok, _, corrected = turtle.up()
assert(ok and corrected and modem_checks == 2 and corrections == 2)
assert(position.x == 84 and position.y == 63 and position.direction == 2)
has_fix = false
for _ = 1, 64 do assert(turtle.forward()) end
assert(modem_checks == 3 and corrections == 2 and position.x == 148)
assert(sides.right.name == normal and slots[2].name == advanced and swaps == 6)
locked = true
for _ = 1, 64 do assert(turtle.forward()) end
assert(modem_checks == 3 and swaps == 6, "A locked first wireless side cannot be swapped")
locked = false
require("controller/equipment").reserve_mining("right")
for _ = 1, 64 do assert(turtle.forward()) end
assert(modem_checks == 3 and swaps == 6, "GPS must not borrow the reserved equipment side")
print("Ender GPS checks startup and each 64 moves, corrects XYZ, retains facing, and restores equipment")
