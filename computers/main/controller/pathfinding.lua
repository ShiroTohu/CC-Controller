-- Sparse voxel map and bounded A*. Unknown cells are never traversable.
local planner = {}
planner.deltas = { { 1, 0, 0 }, { -1, 0, 0 }, { 0, 0, 1 },
    { 0, 0, -1 }, { 0, 1, 0 }, { 0, -1, 0 } }

function planner.key(p) return string.format("%d,%d,%d", p.x, p.y, p.z) end
function planner.point(key)
    local x, y, z = key:match("^(%-?%d+),(%-?%d+),(%-?%d+)$")
    if x then return { x = tonumber(x), y = tonumber(y), z = tonumber(z) } end
end
function planner.neighbor(p, delta)
    return { x = p.x + delta[1], y = p.y + delta[2], z = p.z + delta[3] }
end
function planner.distance(a, b)
    return math.abs(a.x - b.x) + math.abs(a.y - b.y) + math.abs(a.z - b.z)
end
function planner.inside(p, home, limits)
    return math.abs(p.x) <= 30000000 and math.abs(p.z) <= 30000000
        and math.abs(p.x - home.x) <= limits.radius and math.abs(p.z - home.z) <= limits.radius
        and p.y >= math.max(-64, home.y - limits.depth)
        and p.y <= math.min(319, home.y + limits.height)
end

local function push(heap, value)
    local index = #heap + 1
    while index > 1 do
        local parent = math.floor(index / 2)
        if heap[parent].score <= value.score then break end
        heap[index] = heap[parent]; index = parent
    end
    heap[index] = value
end
local function pop(heap)
    local first, last = heap[1], table.remove(heap)
    if #heap > 0 then
        local index = 1
        while index * 2 <= #heap do
            local child = index * 2
            if heap[child + 1] and heap[child + 1].score < heap[child].score then child = child + 1 end
            if last.score <= heap[child].score then break end
            heap[index] = heap[child]; index = child
        end
        heap[index] = last
    end
    return first
end

function planner.path(cells, start, goal, avoid, cooperate)
    local first, destination = planner.key(start), planner.key(goal)
    if cells[first] ~= "air" or cells[destination] ~= "air" then return nil end
    local heap, cost, parent, closed = {}, { [first] = 0 }, {}, {}
    push(heap, { key = first, point = start, score = planner.distance(start, goal) })
    local expanded = 0
    while #heap > 0 do
        local node = pop(heap)
        if not closed[node.key] then
            if node.key == destination then
                local reversed, key = {}, destination
                while key ~= first do
                    reversed[#reversed + 1] = planner.point(key); key = parent[key]
                end
                local result = {}
                for index = #reversed, 1, -1 do result[#result + 1] = reversed[index] end
                return result
            end
            closed[node.key] = true
            expanded = expanded + 1
            if expanded % 128 == 0 and cooperate and not cooperate() then return nil end
            for _, delta in ipairs(planner.deltas) do
                local point = planner.neighbor(node.point, delta)
                local key = planner.key(point)
                if cells[key] == "air" and not closed[key]
                    and not (avoid and avoid[node.key .. ">" .. key]) then
                    local next_cost = cost[node.key] + 1
                    if not cost[key] or next_cost < cost[key] then
                        cost[key], parent[key] = next_cost, node.key
                        push(heap, { key = key, point = point,
                            score = next_cost + planner.distance(point, goal) })
                    end
                end
            end
        end
    end
end

function planner.frontiers(state, current)
    local result = {}
    for key, kind in pairs(state.cells) do
        if kind == "air" and not state.scanned[key] then
            local point, surface = planner.point(key), false
            for _, delta in ipairs(planner.deltas) do
                local neighbor = state.cells[planner.key(planner.neighbor(point, delta))]
                if neighbor and neighbor ~= "air" then surface = true; break end
            end
            result[#result + 1] = { point = point, key = key,
                score = planner.distance(current, point) + math.max(0, point.y - state.home.y) * 8
                    + (surface and 0 or 8) }
        end
    end
    table.sort(result, function(a, b)
        if a.score == b.score then return a.key < b.key end
        return a.score < b.score
    end)
    return result
end

return planner
