-- Execute exactly one checked instruction; the server owns all Mine planning.
local mining = {}
local observation = require("controller/block_observation")
local inventory = require("controller/mining_inventory")
local headings = { north = {0, 0, -1}, east = {1, 0, 0}, south = {0, 0, 1}, west = {-1, 0, 0} }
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
        type(a.job_token) == "string" and type(a.journal_id) == "string" and
        a.job_id == b.job_id and a.sequence == b.sequence and
        a.job_token == b.job_token and type(a.action_token) == "string"
        and a.action_token == b.action_token and a.journal_id == b.journal_id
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

local function valid_journal(record)
    if type(record) ~= "table" or record.version ~= 2 or type(record.id) ~= "string" then return false end
    local marker = record.receipt
    if marker and (
        type(marker) ~= "table" or not positive(marker.job_id) or not positive(marker.sequence)
        or type(marker.job_token) ~= "string" or type(marker.action_token) ~= "string"
        or marker.journal_id ~= record.id
        or type(marker.started) ~= "boolean"
    ) then return false end
    local fence = record.fence
    if fence and (type(fence) ~= "table" or type(fence.job_token) ~= "string"
        or not positive(fence.sequence)) then return false end
    return not record.result or same_receipt(record.result, marker)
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
    local prefix = options.build and "/.controller-build-" or "/.controller-mine-"
    local journal_path, result_path = prefix .. "action.json", prefix .. "result.json"
    local reservation_path = prefix .. "reservation.json"
    local function save_journal(record)
        -- A scratch file after interruption can never prove non-execution.
        write(result_path, record)
        if fs.exists(journal_path) then fs.delete(journal_path) end
        fs.move(result_path, journal_path)
    end
    local bot, position, equipment = options.bot, options.position, options.equipment
    local now, connected = options.now, options.connected
    local boot_id = string.format("%.0f:%d", now(), math.random(1, 2147483647))
    local record, intact = read(journal_path)
    local reservation, reservation_ok = read(reservation_path)
    if not reservation_ok then reservation = nil end
    local journal_ok = true
    if not intact or fs.exists(result_path) or not valid_journal(record) then
        -- Missing, legacy or damaged data starts a new identity. The server
        -- can still hold any old armed action for explicit recovery.
        record = { version = 2, id = string.format("%.0f:%d:%d", now(),
            math.random(1, 2147483647), math.random(1, 2147483647)) }
        journal_ok = pcall(save_journal, record)
    end
    local receipt, result = record.receipt, record.result
    local active, run_id, stopped_run, acknowledged = false, nil, nil, false

    local function save(marker, outcome, fence)
        local next_record = { version = 2, id = record.id, receipt = marker,
            result = outcome, fence = fence or record.fence, cargo = record.cargo }
        if not pcall(save_journal, next_record) then journal_ok = false; return false end
        record, receipt, result = next_record, marker, outcome
        journal_ok = true
        acknowledged = false
        return true
    end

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
        if options.build then return true end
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
            return data.name, not not (fluids[data.name] or (data.state and data.state.waterlogged)),
                observation.state(data)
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
        if command.kind == "move" and options.refuel then
            options.refuel()
            if not alive() or not same(pose(), current) then return "stopped" end
        end
        if command.kind == "dig" and free_slots() < 2 then return "stopped" end
        local observed, hazard, state = inspect(inspection)
        if command.kind == "inspect" then return observed and "ok" or "blocked", observed, hazard, state end
        if not alive() or not same(pose(), current) then return "stopped", observed, hazard, state end
        if command.kind == "unload" then
            if not observed or AIR[observed] or hazard then
                return "blocked", observed, hazard, state, false, "Deposit container missing or hazardous"
            end
            local side = translation == "up" and "top" or translation == "down" and "bottom" or "front"
            local cargo = record.cargo
            if cargo and cargo.job_token ~= command.job_token then cargo = nil end
            local status, done, reason = inventory.unload(bot, cargo, side,
                function() return alive() and same(pose(), current) end,
                function() return save(receipt, nil) end)
            return status, observed, hazard, state, done, reason
        end
        if command.kind == "move" then
            local fuel = bot.getFuelLevel()
            if not observed or not AIR[observed] or hazard
                or (fuel ~= "unlimited" and (type(fuel) ~= "number" or fuel < 1)) then
                return "blocked", observed, hazard, state
            end
            local moved, _, corrected = bot[translation]()
            return corrected and "uncertain" or moved and "ok" or "blocked", observed, hazard, state
        end
        if options.build then
            if command.kind ~= "place" or not AIR[observed] or hazard
                or not options.build_types[command.block_type] then
                return "blocked", observed, hazard, state
            end
            local slot
            for index = 1, 16 do
                local item = bot.getItemDetail(index)
                if item and item.name == command.block_type and item.count > 0 then slot = index; break end
            end
            if not slot then return "blocked", observed, hazard, state end
            local previous = bot.getSelectedSlot()
            bot.select(slot)
            local item = bot.getItemDetail(slot)
            -- Inventory reads/selection yield too. Re-inspect immediately
            -- before place; never dig, replace liquids, or use a different item.
            observed, hazard, state = inspect(inspection)
            item = bot.getItemDetail(slot)
            if not alive() or not same(pose(), current) then
                bot.select(previous); return "stopped", observed, hazard, state
            end
            if not item or item.name ~= command.block_type or bot.getSelectedSlot() ~= slot
                or not AIR[observed] or hazard then
                bot.select(previous); return "blocked", observed, hazard, state
            end
            local placing = translation == "up" and "placeUp" or translation == "down" and "placeDown" or "place"
            local success = bot[placing]()
            bot.select(previous)
            local after, exposed_hazard, exposed_state = inspect(inspection)
            return success and "ok" or "blocked", after, exposed_hazard, exposed_state
        end
        if command.kind ~= "dig" or not observed or not permitted[observed] or hazard
            or command.block_type ~= observed then
            return "blocked", observed, hazard, state
        end
        local before = inventory.snapshot(bot)
        local success = bot[digging](tool)
        inventory.credit(record.cargo, before, inventory.snapshot(bot))
        local inspected, after, exposed_hazard, exposed_state = pcall(inspect, inspection)
        if not inspected then after, exposed_hazard, exposed_state = nil, nil, nil end
        return success and "ok" or "blocked", after, exposed_hazard, exposed_state
    end

    local function bound(command)
        return journal_ok and reservation and command.job_id == reservation.job_id
            and command.job_token == reservation.job_token and command.journal_id == record.id
            and positive(command.sequence)
    end

    local function fenced(command)
        local fence = record.fence
        return fence and fence.job_token == command.job_token and fence.sequence >= command.sequence
    end

    local function prepare(command)
        if not bound(command) or not (same_receipt(command.previous, receipt)
            or (command.previous == nil and receipt == nil)) then return false end
        if receipt and receipt.job_token == command.job_token and receipt.sequence >= command.sequence then
            return false
        end
        local marker = {
            job_id = command.job_id, sequence = command.sequence, job_token = command.job_token,
            action_token = command.action_token, journal_id = command.journal_id,
            kind = command.kind, expected = command.expected,
            target = command.target, started = false,
        }
        return save(marker, nil)
    end

    local function save_result(marker, status, observed, hazard, state, stopped_proof, done, reason)
        return save(marker, {
            job_id = marker.job_id, sequence = marker.sequence, job_token = marker.job_token,
            action_token = marker.action_token, journal_id = marker.journal_id,
            pose = pose(), status = status,
            observed = observed, hazard = hazard or false, observed_state = state,
            deposit_done = done or false, reason = reason,
            -- "stopped" is only returned before the requested native call.
            unexecuted = status == "stopped" and (stopped_proof or "before_native") or nil,
        })
    end

    local function execute(command, connection, available)
        if not (bound(command) and command.execute == true and same_receipt(command, receipt)
            and not receipt.started and not record.result and not fenced(command)) then return end
        -- Store the start fence before touching any native operation.
        receipt.started = true
        if not save(receipt, nil) then return end
        local ok, status, observed, hazard, state, done, reason = true, "stopped"
        if available then ok, status, observed, hazard, state, done, reason = pcall(run, command, connection) end
        save_result(receipt, ok and status or "uncertain", observed, hazard, state, nil, done, reason)
    end

    local function on_state(state)
        if type(state) ~= "table" then return end
        if state.ack and same_receipt(state.ack, receipt) then
            result, acknowledged = nil, true
        end
        active = state.active == true
        if run_id ~= state.run_id then stopped_run = nil end
        run_id = state.run_id
        if state.job_id == nil then
            if fs.exists(reservation_path) and not pcall(fs.delete, reservation_path) then return end
            reservation = nil
            if not options.build then equipment.reserve_mining(nil) end
            return
        end
        if not positive(state.job_id) or type(state.job_token) ~= "string"
            or (state.loader_side ~= "left" and state.loader_side ~= "right")
            or type(state.loader_item) ~= "string" then return end
        if not reservation or reservation.job_id ~= state.job_id or reservation.side ~= state.loader_side
            or reservation.item ~= state.loader_item or reservation.job_token ~= state.job_token then
            local next_reservation = { job_id = state.job_id, side = state.loader_side,
                item = state.loader_item, job_token = state.job_token }
            if not options.build then equipment.reserve_mining(next_reservation.side) end
            if not pcall(write, reservation_path, next_reservation) then journal_ok = false; return end
            reservation = next_reservation
        end
        if not record.cargo or record.cargo.job_token ~= state.job_token then
            record.cargo = { job_token = state.job_token, baseline = inventory.snapshot(bot) or {}, mined = {} }
            if not save(receipt, result or record.result) then return end
        end
        local fence = state.quiesce
        if type(fence) == "table" and fence.job_token == state.job_token and positive(fence.sequence)
            and options.available() and not fenced(fence) then
            -- Fence delayed execute packets before a fresh browser probe can
            -- report this specific action as quiescent.
            save(receipt, result or record.result, fence)
        end
        if type(state.action) == "table" then
            local action = state.action
            if action.execute == true then
                if bound(action) and same_receipt(action, receipt) and not receipt.started
                    and not record.result and not fenced(action) then
                    options.dispatch(action)
                end
            elseif active and options.available() then prepare(action) end
        end
        local recovery = state.reconcile
        if type(recovery) == "table" and bound(recovery) and options.available()
            and (same_receipt(recovery, receipt) or (recovery.armed == false and prepare(recovery)))
            and not receipt.started and not record.result
            and (recovery.armed == false or fenced(recovery)) then
            -- A missing receipt is only evidence for a server-unarmed action.
            -- For an armed action require the exact prepared receipt and a
            -- durable fence against any delayed execute packet.
            save_result(receipt, "stopped", nil, nil, nil, "fenced_before_start")
        end
    end

    local function tick()
        local current = pose()
        if not point_ok(current) then return end
        local available = options.available()
        local left, right = equipped("left"), equipped("right")
        local locks = equipment.locks() or {}
        local free = free_slots()
        -- A reboot between native execution and its durable result is never
        -- a reason to retry a dig. Keep the fresh evidence until exact ack.
        if receipt and receipt.started and receipt.kind == "dig"
            and (not result or (result.status == "uncertain" and not result.rechecked)) and not acknowledged
            and active and available
            and reservation and reservation.job_token == receipt.job_token and same(current, receipt.expected) then
            local method = operations(current, receipt.target)
            if method then
                local observed, hazard, state = inspect(method)
                if observed then
                    local evidence = {
                        job_id = receipt.job_id, sequence = receipt.sequence, pose = pose(),
                        job_token = receipt.job_token, action_token = receipt.action_token,
                        journal_id = receipt.journal_id,
                        status = "uncertain", observed = observed, hazard = hazard or false, observed_state = state,
                        rechecked = true,
                    }
                    if not save(receipt, evidence) then result = evidence end
                end
            end
        end
        local fence = record.fence
        local quiescent = available and options.available()
        local snapshot = {
            pose = pose(), available = quiescent, fuel = bot.getFuelLevel(),
            left = left, right = right, left_locked = locks.left or false, right_locked = locks.right or false,
            free_slots = free, bound_job = reservation and reservation.job_id,
            stop_job = stopped_run and reservation and reservation.job_id, stop_run = stopped_run,
            journal_ok = journal_ok, journal_protocol = 2, journal_id = record.id,
            deposit_protocol = 1,
            receipt = receipt and { job_id = receipt.job_id, sequence = receipt.sequence,
                job_token = receipt.job_token, action_token = receipt.action_token,
                journal_id = receipt.journal_id },
            result = result, boot_id = boot_id,
            quiescent_for = journal_ok and quiescent and fence
                and (fence.job_token .. ":" .. fence.sequence) or nil,
        }
        if options.build then
            snapshot.build_protocol, snapshot.inventory = 1, {}
            for index = 1, 16 do
                local item = bot.getItemDetail(index)
                if item then snapshot.inventory[tostring(index)] = { name = item.name, count = item.count } end
            end
        end
        return snapshot
    end

    return {
        on_state = on_state, tick = tick, execute = execute,
        stop = function() if reservation and active then stopped_run = run_id end end,
        active = function() return active end,
        reserved = function() return reservation ~= nil or fs.exists(reservation_path) end,
    }
end

return mining
