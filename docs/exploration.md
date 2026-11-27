# Autonomous world exploration

## Try it in Minecraft

1. Stop the old controller, back up any customized `controller/config.lua`, run
   `wget run http://localhost:8000/install.lua` again, restore your server URL and
   desired exploration limits, and reboot. Existing position/enrollment files
   remain in place; installation alone does not start movement.
2. Verify the coordinates and heading, refuel the turtle, and open the map in the
   browser. Put the turtle somewhere with an open route around a tree and, for a
   cave test, a reachable cave entrance.
3. Press **R**. The first start establishes the current coordinates as **home**.
   The turtle inspects all six neighbors, chooses an unvisited known-air frontier,
   and uses A* through known air to reach it. Solid-neighbor frontiers are favored
   and upward exploration is penalized, rather than blindly climbing tree canopies.
4. Press **X** to pause between completed actions; **R** resumes. **Q** stops the
   controller safely. Restarting still boots into the idle dashboard.
5. When fuel approaches the known return-path cost plus its reserve, or a map/step
   limit is reached, it returns home. It also returns when there are no currently
   reachable frontiers. If the route home is blocked or fuel is already inadequate,
   it pauses and logs the problem rather than digging or repeatedly burning fuel.

It **never digs, attacks, places blocks, consumes inventory fuel, or enters an
inspected non-air cell**, including leaves, water and lava. Routes are re-inspected
before each move. Entity-like obstructions get at most three attempts per directed
edge per run, then the planner tries another route. A new R/run retries those edges.
Fuel must be supplied manually; unlimited-fuel servers are supported.

## Bounds and storage

Defaults in `controller/config.lua`:

```lua
exploration = {
    radius = 32, depth = 384, height = 16,
    max_cells = 4096, max_steps = 10000, fuel_reserve = 20,
}
```

- X and Z stay within home ±32 blocks; Y extends down to the world minimum
  (−64) and up to home +16, clamped to Y=319. World-border coordinates are bounded.
- The **4,096-cell cap counts air and non-air observations**, not only visible
  blocks. It will often stop before covering the full bounding volume. This is
  intentionally a conservative first expedition, not an infinite-world promise.
- `max_steps` counts successful moves across resumed runs. Returning is allowed
  beyond this exploration limit. Turns do not consume movement fuel.
- A sparse `exploration.json` checkpoint holds home, observations, surveyed cells,
  move count, a bounded pending upload queue, and enrollment identity (never the
  credential). A temporary file and `.bak` allow recovery from an interrupted
  checkpoint replacement. Checkpoints are made after surveys/moves and on pause.
- Position tracking remains in `position.json`; do not relocate the turtle without
  correcting its tracked coordinates. Pending checkpoint uploads are replayed
  idempotently when resumed; map events are not a fully acknowledged delivery log.
- To start a **new expedition**, while idle archive/rename both `exploration.json`
  and `exploration.json.bak`, then press R. This resets home and local planning,
  **not** the website's stored map. Do this when changing bounds/world/enrollment.
  Increasing the cell/step cap alone can resume the existing expedition.

Unchanged observations are deduplicated before upload. When the 128-cell upload
queue approaches capacity, exploration waits for network/rate-limit capacity and
remains cancellable. Offline/manual movement still has only a bounded best-effort
queue; server quota/rejection logs must be checked rather than ignored.

## What the website receives

Solid blocks and `minecraft:air` observations use the existing authenticated,
owner/world/dimension-scoped `block` messages. The server already supports these
names and stores air observations durably. The frontend treats air as empty space,
removing stale visible blocks live and filtering air from reconnect snapshots.
The local planner distinguishes **unknown**, **air**, and **non-air**; the website
does not yet visualize that distinction as an exploration/coverage overlay.

## Limits and first verification

This only maps surfaces next to **reachable air** within the configured bounds.
Sealed caves, buried ores, tree interiors, and other hidden solids cannot be seen
through blocks. Trees are left intact. Loaded/ticking Minecraft chunks and a
working connection are still required; the controller does not provide chunk
loading. Dynamic cave-ins/liquid flows or modded inspection behavior can invalidate
a previously safe route, so do not assume guaranteed unattended recovery.

The automated simulation covers tree trunks/canopies, connected vertical caves,
inspected water, shortest-path detours, cancellation/resume, enrollment mismatch,
fuel return, map/step caps, entity retry bounds, queued uploads, and interrupted
checkpoint recovery. Run from the repository root:

```sh
lua tests/lua/pathfinding_test.lua
lua tests/lua/exploration_test.lua
lua tests/lua/exploration_store_test.lua
lua tests/lua/controller_test.lua
lua tests/lua/startup_exploration_test.lua
```

**An actual Minecraft run is still required.** First check that the turtle travels
beneath/around the canopy, descends a reachable cave entrance, resumes after X/R,
and returns before exhausting fuel. Then inspect the resulting browser map for
gaps or bad coordinates before increasing expedition limits.
