# Server-led world exploration

The server now owns frontier selection, A* routing, shared-map lookup, and durable
exploration progress. The turtle is a non-destructive **one-step executor**: it
keeps its pose, one instruction, and at most six observations, not a growing map.
The former 4,096-cell/radius/step caps no longer stop the default explorer.

## Upgrade and recover a capped turtle

1. Press **X** to pause the old explorer, then **Q** to exit its dashboard. Keep
   `position.json`, `credentials.json`, `exploration.json`, and its `.bak` intact.
2. Back up the backend database and update/restart the backend. New planning tables
   are added automatically; existing maps/accounts are not dropped. With the local
   development setup, use `docker compose up --build -d`.
3. Back up your customized `controller/config.lua`, reinstall the Lua files with
   `wget run http://localhost:8000/install.lua` (use your actual server address),
   restore your configuration, and reboot. Existing configs without the new
   `planner` section use safe defaults. The dashboard still starts **idle**.
4. Check the tracked pose, refuel, and press **R**. If a matching legacy checkpoint
   exists, its known-air trail/survey flags are imported in batches of **128**.
   Its original home is preserved. The checkpoint files are not modified/deleted.
   This restores return-route knowledge even where occupied cells were removed
   from the old visible block map. Existing solid observations stay on the server.
5. Once imported, subsequent starts skip loading the legacy map. Old local
   `exploration.radius/depth/height/max_cells/max_steps` settings are not used by
   the server planner. There is no automatic 4,096-cell stop or 32-block radius.

A checkpoint from another server/enrollment, or with invalid coordinates, is not
silently imported. Preserve it and resolve the scope/pose mismatch before retrying.
Do not delete progress to work around a capacity message.

## Controls and behavior

The website can also start/resume or pause a selected turtle: choose **World
explorer** in its **Run program** dropdown and click **Run** or **Pause**.
This requires an updated turtle controller and owner/shared-control permission;
it uses the same worker and persisted job as the local keys. See
[remote controls and acknowledgement behavior](device-explorer.md#remote-explorer-controls).

- **R:** start/resume the persisted server job. A new run invalidates its previous
   instruction sequence and starts with a fresh local survey.
- **H twice within 10 seconds:** when the turtle is idle and connected, start
  exploration with the current position as its new return point. Use this if the
  old home is no longer usable. Terrain observations and exploration history
  are kept. Requires an updated backend and turtle controller.
- **X:** pause locally between completed native actions. It never starts another
  step after cancellation; the server is notified when reachable.
- **Q:** exit after safely stopping the worker. **E:** re-enroll while idle.
- Each instruction is either a **survey** or a **move to one adjacent cell**.
  The executor surveys with an equipped Geo Scanner or checks the six neighboring
  cells when scanner coverage is unavailable. No executable Lua, arbitrary commands, or long route
  queues are accepted. Expected pose/run/sequence must match before execution.
- The turtle re-inspects before movement, never digs/attacks/places blocks, and
  avoids inspected solids, leaves, water, and lava. Entity-like failures get at
  most three attempts; the server temporarily avoids that edge and replans.
- When choosing where to survey next, the planner favors gaps it can approach
  within eight moves: unmapped strips up to 24 blocks wide between known-air
  cells at the same height. This helps fill holes left inside a surveyed loop
  before expanding outward. Applied exploration bounds still limit the survey.
- Fuel is reported to the server. It plans a known-air return route and returns
  before the reserve is exhausted. At home, refuel manually and press R to continue.
  No inventory is consumed automatically. Unlimited-fuel servers are supported.
- Lost connection, revoked credentials, bad/stale instructions, and unresolvable
  return paths stop further movement. Partial native actions are not cancelled;
  successful movement still updates `position.json`.

The right panel shows **Planner status and reason**, and status changes appear in
the logs. `GET /api/v1/exploration/{computer_id}` exposes the persisted status,
reason, home, move count, and known-air visit count under existing turtle-view
permissions. If a pause notification cannot reach the server, its last status may
remain "running" until the next R; the executor nevertheless stays stopped.

## Server storage, compute and sharing

- `ExplorationJob` stores the current run, cached response, home, status, and bounded
  temporary edge exclusions. `ExplorationVisit` stores known-air/survey information
  in the database. Ordinary scoped block observations remain in the existing block table.
- Map data is loaded lazily in **16×16×16 chunks** with a bounded LRU cache per
  request. A bounded number of planners run off the API event loop concurrently.
  There is no full-world map retained in turtle RAM or a process-global map cache.
- Existing ownership, organisation map-sharing, world and dimension rules apply.
  Permitted observations/survey flags from other turtles guide routes and frontier
  choice. Private maps do not become shared merely by enabling exploration.
- Shared observations can be stale. The physical executor still checks every step.
  This is not a fleet-wide frontier reservation/task-assignment system; turtles can
  choose overlapping work and physical obstructions are handled conservatively.
- New observations and acknowledgements are stored with the next response in one
  transaction. Retries of the current request return the cached instruction rather
  than advancing twice. A restart resumes from the reported pose, not by replaying
  an old motor command. Only one command is ever in flight on the turtle.
- Machine control uses `POST /api/v1/device/exploration` with the existing enrolled
  bearer credential. Browser cookies alone cannot control a turtle. Start/import/
  step/pause requests are bounded and sequenced. Observation batches still consume
  the existing device/user/org upload limits; rate-limit waits remain cancellable.
- Automatic duplicate socket block uploads are suppressed during server execution;
  pose, turn timing, heartbeat, and logs still stream over the existing WebSocket.

Server environment settings (restart the backend after changing them):

| Setting | Default | Purpose |
| --- | --- | --- |
| `EXPLORATION_CACHE_CHUNKS` | 32 | Maximum map chunks cached per request |
| `EXPLORATION_PARALLEL_PLANS` | 2 | Concurrent CPU/SQL planners |
| `EXPLORATION_SEARCH_NODES` | 50000 | Maximum expanded nodes per search |
| `EXPLORATION_SEARCH_SECONDS` | 3 | Planning time budget per request |
| `EXPLORATION_VISITS_PER_DEVICE` | 0 | Optional durable known-air visit quota (`0` is unlimited) |
| `EXPLORATION_FUEL_RESERVE` | 20 | Fuel kept beyond the known return route |

**Settings → Admin → Maximum exploration time** is unlimited by default. When
configured, the limit applies per run after legacy trail import, and the turtle
begins returning home after its current step.

The existing **Server policy → blocks per user/org** settings still limit terrain
storage. Resource exhaustion is **not unlimited growth**: the job pauses with an
explicit quota/planning-budget reason and no further movement. Increase the named
server limit (or resolve the blockage/fuel/pose issue), then press R to resume the
same progress. It does not reset the map or silently keep running a dead loop.
Use one API worker, as required by the existing in-process live-event architecture.

### Fast-tick servers and upload limits

As a server administrator, open **Access settings → Server policy → Block
observations/min/turtle**, enter a rate, then click **Save server policy**. The
default is **300**; the supported range is **1–600,000**. This limits uploads,
not stored map size. A survey reports up to six block observations, so 40 surveys
per real second need roughly 14,400 observations/minute. **30,000** is a starting
point for a fast-tick server (including 200 ticks/second), not a performance guarantee.
Tune it to the actual request rate and server capacity.

The upload burst allowance and planner-control rate scale with this policy.
Changes take effect on subsequent requests without rebooting the turtle or
restarting the backend. User/org upload limits remain 5×/20× the per-turtle rate.
Other telemetry, storage and planning safeguards remain separate; increasing the
Minecraft tick rate does not speed up the server's real-time rate-limit clock.

## Boundaries and verification

An equipped Advanced Peripherals **Geo Scanner** supplies open and occupied
space to the planner, letting the turtle move toward the edge of known terrain
without turning to inspect every side after each step. It still checks the
destination immediately before moving.
The turtle scans at the start and again after moving at least the last scan radius
(at least four blocks) away from its previous scan center. The default radius
cap is 16, the standard Advanced Peripherals maximum; the turtle uses a smaller
radius if needed to scan without spending fuel. If a free sweep is unavailable,
including during cooldown, the turtle inspects its neighbors and keeps exploring
within the planner's movement fuel budget. Explicit Search scans can spend fuel
above the known return reserve. With Auto refuel enabled, an explicit scan can
use coal, charcoal, or coal blocks from inventory if the requested radius needs more fuel.

The planner keeps compact coverage from recent scans in the current run; it
discards that coverage on a GPS correction or when starting a new run.
Scanner data also fills previously unobserved blocks, including buried blocks. A
background upload respects the observation rate limit and leaves the planner
capacity for nearby inspections. It uploads the closest blocks first and gives
each new scan priority over the previous scan's remaining blocks. The planning
mask recognizes air only inside a valid scanner sweep; background map uploads
don't write air or overwrite newer close-range observations.
Without a scanner, exploration still maps surfaces next to reachable air.

Direct turtle inspections record block properties. On scanner-guided routes,
the turtle also inspects likely stateful blocks when they become adjacent,
without taking detours. Distant scans provide block IDs and locations. A later
scan does not replace verified properties with guesses.

The viewport uses these observations for slab halves, stair shapes and facing,
open doors and trapdoors, and other supported models. Hover a block to see all
its recorded properties. Older observations gain this detail when a turtle
running the updated controller inspects those blocks again.

The server writes each accepted scanner or survey batch in one transaction.
Changed terrain advances the relevant 16×16×16 section revisions in that same
transaction. The viewport loads terrain near its focus (or the turtle under
manual control) first, then fills in the rest of the map in the background.
Moving the camera keeps loaded terrain in view. Nearby edits arrive through a
live section subscription; a paged revision index checks the rest of the map.
Reconnecting keeps the cached terrain and fetches geometry only where the server
revision changed. Older clients can still use the full-world stream.

With an Ender Modem equipped or available for a reversible inventory swap, the
controller checks GPS at startup and after every 64 successful moves. If GPS
reports drift, the turtle corrects X/Y/Z in `position.json`, keeps its facing,
drops unsent observations, and requests a new plan from the corrected position.
If the corrected position is disconnected from the old home on the map, the
explorer pauses and displays the saved home's coordinates. Press **R** after
restoring a path home, or use **H twice** at the position you want to return to.
Failed fixes leave the current coordinates in place. Swaps require CC:Tweaked's
equipped-item API and respect equipment locks. The former upgrade and selected
inventory slot are restored. Already stored map observations are not moved.

Vanilla-height coordinates (Y −64…319), Minecraft world-border bounds,
loaded/ticking chunks, and a working connection still apply. There is no chunk
loader or guarantee of recovery through cave-ins/liquid flows.

Automated tests cover server A* tree detours and caves, a finite simulated expedition
returning home, shared/private map boundaries, bounded caches/searches, fuel return,
capacity recovery above the old cap, idempotent requests, token revocation, invalid
commands/poses, local cancellation/disconnection, and bounded legacy import.

```sh
cd backend
.venv/bin/pytest tests/api/test_server_exploration.py tests/unit/test_exploration_planner.py
```

From the repository root:

```sh
lua tests/lua/server_exploration_test.lua
lua tests/lua/controller_test.lua
lua tests/lua/startup_exploration_test.lua
```

Legacy local-planner/checkpoint tests are retained for recovery compatibility.
**A real Minecraft upgrade/expedition remains the next acceptance check**: confirm
legacy import, R/X behavior, planner status, correct map coordinates, and a return
before fuel exhaustion before leaving a larger run unattended.
