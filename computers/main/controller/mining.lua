-- Execute exactly one checked instruction; the server owns all Mine planning.
local mining = {}
local headings = { north = {0, 0, -1}, east = {1, 0, 0}, south = {0, 0, 1}, west = {-1, 0, 0} }
local journal_path = "/.controller-mine-action.json"
local result_path = "/.controller-mine-result.json"
local reservation_path = "/.controller-mine-reservation.json"
local AIR = { ["minecraft:air"] = true, ["minecraft:cave_air"] = true, ["minecraft:void_air"] = true }
local fluids = { ["minecraft:water"] = true, ["minecraft:lava"] = true, ["minecraft:bubble_column"] = true }
local permitted = {}
for _, id in ipairs({
    "stone", "cobblestone", "granite", "diorite", "andesite", "deepslate",
    "cobbled_deepslate", "tuff", "calcite", "dripstone_block",
    "dirt", "coarse_dirt", "rooted_dirt", "grass_block", "clay", "sandstone", "red_sandstone",
    "netherrack", "blackstone", "basalt", "smooth_basalt", "end_stone",
    "nether_gold_ore", "nether_quartz_ore", "ancient_debris",
}) do
    permitted["minecraft:" .. id] = true
end
for _, ore in ipairs({ "coal", "iron", "copper", "gold", "redstone", "emerald", "lapis", "diamond" }) do
    permitted["minecraft:" .. ore .. "_ore"] = true
    permitted["minecraft:deepslate_" .. ore .. "_ore"] = true
end

local function positive(value)
    return type(value) == "number" and value > 0 and value % 1 == 0
end

local function same(a, b)
    return type(a) == "table" and type(b) == "table" and
        a.x == b.x and a.y == b.y and a.z == b.z and a.direction == b.direction
end

local function same_receipt(a, b)
    return type(a) == "table" and type(b) == "table" and
        a.job_id == b.job_id and a.sequence == b.sequence
end

local function point_ok(p)
    return type(p) == "table" and type(p.x) == "number" and type(p.y) == "number"
        and type(p.z) == "number" and p.x % 1 == 0 and p.y % 1 == 0 and p.z % 1 == 0
        and math.abs(p.x) <= 30000000 and p.y >= -64 and p.y <= 319 and math.abs(p.z) <= 30000000
end

local function read(path)
    if not fs.exists(path) then return nil, true end
    local file = fs.open(path, "r")
    if not file then return nil, false end
    local ok, data = pcall(textutils.unserializeJSON, file.readAll())
    file.close()
    return data, ok and type(data) == "table"
end

local function write(path, data)
    local raw = textutils.serializeJSON(data)
    local file = fs.open(path, "w")
    if not file then error("Cannot save Mine journal", 0) end
    file.write(raw)
    file.close()
end

local function operations(pose, target)
    if not point_ok(target) then return end
    local x, y, z = target.x - pose.x, target.y - pose.y, target.z - pose.z
    if x == 0 and z == 0 then
        if y == 1 then return "inspectUp", "up", "digUp" end
        if y == -1 then return "inspectDown", "down", "digDown" end
    end
    local delta = headings[pose.direction]
    if delta and x == delta[1] and y == 0 and z == delta[3] then
        return "inspect", "forward", "dig"
    end
end

function mining.new(options)
    local bot, position, equipment = options.bot, options.position, options.equipment
    local now, connected = options.now, options.connected
    local boot_id = string.format("%.0f:%d", now(), math.random(1, 2147483647))
    local receipt, receipt_ok = read(journal_path)
    local result, result_ok = read(result_path)
    local reservation, reservation_ok = read(reservation_path)
    local journal_ok = receipt_ok and result_ok and reservation_ok
    local active, run_id, stopped_run, acknowledged, rechecked = false, nil, nil, false, nil
    if receipt and not (positive(receipt.job_id) and positive(receipt.sequence)) then journal_ok = false end
    if result and not same_receipt(result, receipt) then result = nil end

    local function pose()
        local point = position.get()
        point.facing = nil
        return point
    end

    local function equipped(side)
        local getter = side == "left" and bot.getEquippedLeft or bot.getEquippedRight
        local item = getter and getter()
        return item and item.name or nil
    end

    local function verify_gear()
        local side = reservation and reservation.side
        local locks = equipment.locks()
        if not side or not locks or not locks[side] then return nil end
        local tool_side = side == "left" and "right" or "left"
        if equipped(side) == reservation.item and equipped(tool_side) == "minecraft:diamond_pickaxe" then
            return tool_side
        end
    end

    local function valid_time(command)
        return type(command.expires_at_ms) == "number" and command.expires_at_ms > now()
            and command.expires_at_ms <= now() + 15000
    end

    local function inspect(method)
        local found, data = bot[method]()
        if found and type(data) == "table" and type(data.name) == "string" then
            return data.name, not not (fluids[data.name] or (data.state and data.state.waterlogged))
        end
        if found == false and data == "No block to inspect" then return "minecraft:air", false end
    end

    local function free_slots()
        local free = 0
        for slot = 1, 16 do if bot.getItemCount(slot) == 0 then free = free + 1 end end
        return free
    end

    local function run(command, connection)
        local function alive()
            return active and run_id == command.run_id and stopped_run ~= run_id
                and connected() == connection and valid_time(command)
        end
        local current = pose()
        if not alive() or not same(current, command.expected) then return "stopped" end
        local tool = verify_gear()
        if not tool or not alive() or not same(pose(), current) then return "stopped" end
        if command.kind == "turn_left" or command.kind == "turn_right" then
            local method = command.kind == "turn_left" and "turnLeft" or "turnRight"
            return bot[method]() and "ok" or "blocked"
        end
        local inspection, translation, digging = operations(current, command.target)
        if not inspection then return "stopped" end
        if command.kind == "dig" and free_slots() < 2 then return "stopped" end
        local observed, hazard = inspect(inspection)
        if command.kind == "inspect" then return observed and "ok" or "blocked", observed, hazard end
        if not alive() or not same(pose(), current) then return "stopped", observed, hazard end
        if command.kind == "move" then
            local fuel = bot.getFuelLevel()
            if not observed or not AIR[observed] or hazard
                or (fuel ~= "unlimited" and (type(fuel) ~= "number" or fuel < 1)) then
                return "blocked", observed, hazard
            end
            local moved, _, corrected = bot[translation]()
            return corrected and "uncertain" or moved and "ok" or "blocked", observed, hazard
        end
        if command.kind ~= "dig" or not observed or not permitted[observed] or hazard
            or command.block_type ~= observed then
            return "blocked", observed, hazard
        end
        local success = bot[digging](tool)
        local inspected, after, exposed_hazard = pcall(inspect, inspection)
        if not inspected then after, exposed_hazard = nil, nil end
        return success and "ok" or "blocked", after, exposed_hazard
    end

    local function execute(command, connection, available)
        if not (journal_ok and reservation and command.job_id == reservation.job_id and
            positive(command.sequence) and type(command.job_id) == "number") then return end
        if receipt and receipt.job_id == command.job_id and receipt.sequence >= command.sequence then return end
        local marker = {
            job_id = command.job_id, sequence = command.sequence, kind = command.kind,
            expected = command.expected, target = command.target,
        }
        -- Refuse to start an operation unless its receipt can be recovered after reboot.
        local recorded = pcall(write, journal_path, marker)
        if not recorded then journal_ok = false; return end
        receipt, result, acknowledged, rechecked = marker, nil, false, nil
        local ok, status, observed, hazard = true, "stopped"
        if available then ok, status, observed, hazard = pcall(run, command, connection) end
        local next_result = {
            job_id = command.job_id, sequence = command.sequence, pose = pose(),
            status = ok and status or "uncertain", observed = observed, hazard = hazard or false,
        }
        if pcall(write, result_path, next_result) then result = next_result
        else journal_ok = false end
    end

    local function on_state(state)
        if type(state) ~= "table" then return end
        if state.ack and same_receipt(state.ack, receipt) then
            result, rechecked, acknowledged = nil, nil, true
        end
        active = state.active == true
        if run_id ~= state.run_id then stopped_run = nil end
        run_id = state.run_id
        if state.job_id == nil then
            if reservation and not pcall(fs.delete, reservation_path) then return end
            reservation = nil
            equipment.reserve_mining(nil)
            return
        end
        if not positive(state.job_id) or (state.loader_side ~= "left" and state.loader_side ~= "right")
            or type(state.loader_item) ~= "string" then return end
        if not reservation or reservation.job_id ~= state.job_id or reservation.side ~= state.loader_side
            or reservation.item ~= state.loader_item then
            local next_reservation = { job_id = state.job_id, side = state.loader_side, item = state.loader_item }
            equipment.reserve_mining(next_reservation.side)
            if not pcall(write, reservation_path, next_reservation) then journal_ok = false; return end
            reservation = next_reservation
        end
        if type(state.action) == "table" and not same_receipt(state.action, receipt) then
            options.dispatch(state.action)
        end
        local recovery = state.reconcile
        if type(recovery) == "table" and recovery.boot_id == boot_id and options.available()
            and not same_receipt(recovery, receipt) then
            -- Same boot, no native call in flight, and no receipt for this
            -- sequence: reject it durably before reporting that it never ran.
            execute(recovery, connected(), false)
        end
    end

    local function tick()
        local current = pose()
        if not point_ok(current) then return end
        local available = options.available()
        local left, right = equipped("left"), equipped("right")
        local locks = equipment.locks() or {}
        local free = free_slots()
        local report = result
        -- A reboot between native execution and its durable result is never
        -- a reason to retry a dig. Report a fresh observation independently.
        if receipt and receipt.kind == "dig" and not result and not acknowledged and not rechecked
            and active and available
            and reservation and reservation.job_id == receipt.job_id and same(current, receipt.expected) then
            local method = operations(current, receipt.target)
            if method then
                local observed, hazard = inspect(method)
                rechecked = {
                    job_id = receipt.job_id, sequence = receipt.sequence, pose = pose(),
                    status = "uncertain", observed = observed, hazard = hazard or false,
                }
                report = rechecked
            end
        end
        return {
            pose = pose(), available = available and options.available(), fuel = bot.getFuelLevel(),
            left = left, right = right, left_locked = locks.left or false, right_locked = locks.right or false,
            free_slots = free, bound_job = reservation and reservation.job_id,
            stop_job = stopped_run and reservation and reservation.job_id, stop_run = stopped_run,
            journal_ok = journal_ok, receipt = receipt and { job_id = receipt.job_id, sequence = receipt.sequence },
            result = report, boot_id = boot_id,
        }
    end

    return {
        on_state = on_state, tick = tick, execute = execute,
        stop = function() if reservation and active then stopped_run = run_id end end,
        active = function() return active or not journal_ok end,
        reserved = function() return reservation ~= nil or not journal_ok end,
    }
end

return mining
