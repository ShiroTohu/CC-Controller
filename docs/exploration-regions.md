# Bounded exploration and Fill Mode

## Define an exploration region

- Create a Pathfinding job from Explorer’s **+** menu or the **Ctrl+Tab** wheel.
  Turtles do not get a job automatically.
  Cube edits, Chunk Select, and Fill Mode appear in the yellow viewport tool rail. Use **Cube
  Select** and **Face Select** beside the mode dropdown, just as in Mining Mode.
  Exact bounds are in the **Pathfinding** side panel alongside Turtle details
  and Turtle inventory. Apply, Start, and Pause are in the left tool rail and
  use the existing exploration and program controls. Apply the bounds, then select
  an idle turtle and choose the job under **Assign to** in Turtle details.
  Reopen the job, choose the assigned turtle, and click **Start / resume**.
  Authoring and assignment do not start movement.
- In a multi-cube job, right-click a cube and choose **Move cube to new job**.
  The new job inherits the survey style and Geo Scanner setting and starts
  unassigned. An applied cube is moved out of the source bounds; moving an
  unapplied cube leaves the source's applied bounds as they are.
- Pause exploration before right-clicking the job in Explorer and choosing
  **Delete job**. Deleting the job clears its assignments and bounds. It does
  not erase the map.
- Use the **Route** toolbar button for waypoints. An exploration tool returns
  the viewport to region editing. This does not stop a confirmed route; stop
  it before starting autonomous exploration.
- `ExplorationWorkflow` owns its domain UI and invokes the actual Mining
  viewport/gesture/geometry implementations for Move, Scale, Extrude, Loop Cut,
  duplicate, history, and chunk authoring. It does not publish mining jobs.
- `useScopedMiningDraft` has an optional third `namespace` argument. Its default
  preserves existing Mining storage keys unchanged. Exploration passes
  `exploration:shared:{job_id}` in addition to controller/account/world/dimension
  scope, so it cannot edit an existing Mining draft.
- **Ctrl+Shift+R** or the **Loop Cut** toolbar button starts a cut. **Ctrl+Tab**
  opens the radial mode menu where the browser lets the app handle it.

## Survey style

**Follow terrain** is the default for newly created Pathfinding jobs. The cube
sets the survey bounds. Park the assigned turtle near the ground and include the
ground and the air above it in the region. The turtle surveys along mapped or
newly inspected ground and can follow one-block rises and drops. It doesn't
systematically scan open air above the terrain. It stops and returns home when
there are no reachable terrain frontiers.

**Use Geo Scanner** defaults to on in the Pathfinding panel. An equipped
scanner surveys from the region or from a neighboring survey point. The
sweep can cross the edge; only cells inside the applied bounds are used
for routing or saved to the map. The turtle still checks before moving
and inspects nearby blocks when a free sweep isn't available or the
previous one is still uploading. Pause the job before changing the toggle.

Choose **Survey every reachable cell** and apply the region for the previous
exact behavior. Existing jobs retain their exact policy until explicitly
changed. **Fill Mode** uses exact surveying for the enclosed gap.

Pathfinding cubes and rectangular chunk selections save as two inclusive
corners, with no default volume limit beyond Minecraft's coordinates. The cube
editor supports up to 32 shapes per job. Non-cuboid meshes save as up to 16,384
exact X runs, without a block-count cap. Fill retains a separate limit of
65,536 cells for its search bounds. Existing saved regions keep their geometry.

Server administrators can set **Maximum exploration time** and **Maximum blocks
per Pathfinding cube** in **Settings → Admin**. Both default to `0` (unlimited).
A time limit applies to elapsed time per run. On expiry the turtle finishes its
current step and starts returning through known air. A cube limit applies when
saving bounds; it doesn't resize previously saved regions. Fuel reserves,
coverage exhaustion, explicit pauses, and individual planning budgets still
apply.

Routes may traverse known air outside the region to reach it or return home.
Survey targets must be inside the region in either style. A known-air
cell immediately outside a gap can be used as an entry vantage, but its scan
instruction targets only selected adjacent cells. Unknown cells are never entered
until an inspection has established air. Unreachable targets do not permit
digging, blind entry, or exploration of unrelated outside terrain.

Scoped direct inspections use a finite `scan_targets` list, plus the mandatory
pre-move collision check. The server validates these reports and clips authorized
Geo Scanner sweeps to the exact saved region, including holes. The scanner
doesn't sweep on the return route. An updated controller is needed to scan in
bounded jobs; controllers that support only direct bounded inspections continue
to use them. No region preserves the original exploration path.

Region editing requires the same scoped turtle-control permission as program
controls. Changing/removing bounds requires a paused or completed planner.
Pause and Apply are deliberately separate actions; pause acceptance does not
pretend the turtle has already stopped. Start uses the **applied** region, never
an unapplied preview.

## Fill semantics

Fill Mode picks the unknown cell next to a clicked terrain face, or accepts
explicit seed XYZ. It sends the seed and an inclusive, explicit bounding box to
the server; the whole box must fit within 65,536 cells and contain the seed
strictly inside it.

Fill uses a six-connected void and a solid enclosure whose blocks may touch
diagonally (26-neighbor contact). Known air is not selected and is traversed for
leak detection, so air cannot falsely seal a gap. If the connected void reaches
any bounding face, the operation fails instead of silently clipping an open gap.
For gaps open above or below, enable **Search only at the seed’s Y level**.
This checks the four horizontal neighbors and requires an enclosed perimeter at
that height.
Map permissions and existing visits/scan coverage determine what is known.
The returned exact unknown runs are previewed before Apply. A rejected Fill
does not fall back to a previous cube selection; **Use cube region** explicitly
returns to cube authoring.

## Safe local checks

From the worktree root:

```sh
node --experimental-strip-types --test tests/frontend/exploration-region.test.mjs tests/frontend/mining-chunks.test.mjs tests/frontend/mining-geometry.test.mjs tests/frontend/mining-viewport.test.mjs tests/frontend/routes.test.mjs tests/frontend/camera-navigation.test.mjs
lua tests/lua/server_exploration_test.lua
node tests/frontend/exploration-smoke.mjs
```

The smoke starts an isolated fixture-only Vite middleware server on an ephemeral
loopback HTTP port and a disposable Chromium profile under ignored
`frontend/out/exploration-probe`. API requests are mocked. It does not use a live
app, shared browser, backend service, or database, and stops its own processes.

From `frontend`, use the existing dependencies:

```sh
./node_modules/.bin/tsc --noEmit -p tsconfig.web.json --composite false
./node_modules/.bin/eslint src/renderer/src/components/ExplorationWorkflow.tsx src/renderer/src/lib/explorationRegion.ts src/renderer/src/components/useMiningViewportGestures.ts src/renderer/src/hooks/useMiningDraft.ts
```

From the worktree's `backend` (never another checkout):

```sh
PYTHONPATH="$PWD" OTEL_ENABLED=false DATABASE_URL=sqlite:///:memory: "$HOME/.cache/cc-viewport-probes/backend-venv/bin/python" -m pytest tests/unit/test_exploration_planner.py tests/unit/test_exploration_region.py tests/api/test_exploration_region.py tests/api/test_server_exploration.py tests/api/test_delete_turtle.py -q
```

Local fixtures and tests do not establish live-controller or CI verification.
