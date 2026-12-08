# Turtle dashboard and live telemetry

## Start locally

```sh
docker compose up --build -d
```

The backend does not automatically restart on source changes. Restart it
between turtle runs when deploying backend code, and rebuild the image if its
dependencies change. For a development checkout,
`BACKEND_RELOAD=true docker compose up -d backend` enables Uvicorn source reloads.

Rebuild the frontend image for the new Radix dependency. Open
<http://localhost:5173>. The app now gets its initial world snapshot and subsequent
updates over `/client/ws`; it no longer needs a page reload for turtle movement
or block observations.

On the turtle, exit any existing controller, run the installer once to fetch
the Lua files (including `update.lua`), and reboot:

```text
wget run http://localhost:8000/install.lua http://localhost:8000
reboot
```

First boot asks for the turtle's **current** integer coordinates and cardinal
direction. A valid existing `position.json` is reused. Label the turtle with
`label set Scout` from its shell if desired, then reboot to refresh registration.
It also prompts for a website-issued enrollment key if `credentials.json` is
missing. See [authentication setup](authentication.md), including replacement
keys for restored turtles. Press E while idle to re-enroll after revocation.

Configure the server address and timing in `controller/config.lua`. For a server
elsewhere, replace **both** URLs in the install command with your actual server
address. The optional installer argument sets the download server and the initial
configuration; existing configuration is always preserved. HTTP(S) URLs
are converted to WS(S) for the turtle connection. CC:Tweaked must allow requests
to the server; the Compose ports intentionally remain localhost-only.

## Updates

The turtle checks the server's controller version at dashboard startup and every
five minutes. If it differs from the installed version, a yellow banner says
**Update available! Q, then run update.lua**. This is informational: it does not
interrupt movement/exploration, install code automatically, or reboot the turtle.
A failed/offline check leaves a previously discovered update visible.

Press **Q** and wait for the controller to return to its shell, then type:

```text
update.lua
reboot
```

The command uses `controller/config.lua`'s server address and downloads the latest
installer, so there is no need to retype the URL. It fetches and syntax-checks all
program downloads before replacing files. It preserves existing
`controller/config.lua`, `credentials.json`, `position.json`, and exploration
checkpoints; no re-enrollment or map reset is needed. No saved-state files are
included in the manifest. The installed-version marker is written only after all
program files succeed. A download/syntax failure changes no program files; if a
disk write fails partway through, fix the storage problem and rerun `update.lua`
before rebooting. Reboot only after a successful installation.

Turtles installed before this feature need the full install command above once
to gain the banner and `update.lua`. You can run `update.lua` at any time, even
without a banner. Custom configuration is retained rather than replaced by new
defaults; merge any desired new settings manually.

## In-game screen and controls

Boot shows a fixed name, connection state, heartbeat acknowledgement age,
coordinates/facing, and current-program header. It connects automatically and
**remains idle**. No scanning begins until explicitly requested.

| Control | Action |
| --- | --- |
| W / S | Move forward / backward |
| A / D | Turn left / right |
| Space / Left Shift | Move up / down |
| R | Start/resume non-destructive world exploration |
| X | Pause exploration between actions |
| Q | Stop the controller and return to the shell; waits for an active scanner to stop |
| E | Enter a new single-use enrollment key while idle |
| Page Up / Page Down | Scroll older / newer log rows |
| Mouse wheel | Scroll logs on supported terminals |
| End | Follow the newest logs again |

Movement keys are disabled while a program/action is running. The scanner stops
cooperatively rather than cancelling a successful movement before its position
can be recorded. Ctrl+T is still an emergency termination, not a safe movement
checkpoint. Failed movements/turns are logged and never advance the tracked pose.

Log levels use gray, light gray, yellow, and red on color terminals. Standard
monochrome turtles still display textual severity labels. Long messages wrap;
the header stays fixed while scrolling.

This is a controller dashboard with its built-in scanner, **not** a general
terminal multiplexer for arbitrary shell programs.

## Storage and reconnect behavior

- Installed Lua files are listed dynamically in `/manifest`. Logging creates no
  files. `position.json` is written during movement/turns; `credentials.json` is
  written only on enrollment. Do not share that credential file.
- The [world explorer](exploration.md) additionally saves bounded planning progress
  in `exploration.json` with a recovery copy. Startup remains idle.
- Local history and unsent-log queues are each capped at **120 entries** with
  **256 characters per message**. Entries share references while in both queues;
  message text is bounded to roughly 60 KiB at worst, plus Lua table/UI overhead.
- Offline block observations are deduplicated and capped at **128 cells**.
  Position telemetry is coalesced to the latest pose, not an unbounded event queue.
- Heartbeats run every **5 seconds**. The default acknowledgement/server timeout
  is **20 seconds**. Turtle reconnect delay grows from 2 seconds up to 60 seconds;
  successful registration resets it. Each reconnect re-registers the latest pose.
- The server retains the newest **1,000 diagnostic entries per turtle** in SQLite,
  across reconnects/restarts. Timestamps are server receipt times in UTC.
- Forwarding is best-effort: oldest queued entries can be dropped while offline,
  and a connection failure after send can lose an unacknowledged log. This is not
  a durable audit log. Local memory history disappears on reboot.
- The browser keeps **200 recent received logs** and shows last-known positions
  as unknown/offline when its live connection is unavailable. Scrolling up pauses
  automatic log following; use Latest to resume.

The server can return retained history with
`GET /api/v1/computers/{id}/logs?limit=200` (maximum 500 per request). The current
panel filters its recent received entries; it does not page through full history.

The right-hand [device explorer](device-explorer.md) lists turtles and computers
in a collapsible tree, with the selected device's status, coordinates, heading,
and (for turtles) **Focus** beneath it.
It extends beside the logs on desktop, stopping only at the shared statistics
footer; logs occupy a separate bottom panel under the 3D viewport, not under the
right panel. Selecting a device in the tree
or a turtle in the viewport filters those logs; **All devices** restores the combined view.
Scrolling up pauses automatic following; **Latest ↓** returns to the newest
entry. The log viewer uses Radix Scroll Area and retains severity colors and
timestamps. On narrow screens, the viewport, device explorer, and logs stack vertically.
This is a layout change only: stream permissions, server retention, and the
200-entry browser history cap are unchanged.
The visible history-retention banner has been removed from the log panel.

Hover a mapped block in the viewport to outline it and show its full namespaced
block name beside the cursor. The outline eases between hovered blocks without
overshoot; the label follows the pointer and stays within the viewport. Hover
inspection hides during camera drags, over empty space/turtle bodies, and when
leaving the viewport. It refreshes when blocks or the camera change, including
removal of a block while the pointer is stationary. Tooltip and outline do not
intercept clicks or change turtle selection, and the outline is excluded from
the footer's geometry counts. Touch camera gestures do not activate hover labels.
Run `yarn test:picking` for ray-picking, occlusion, live-data and easing checks.

At the very bottom, a narrow full-width footer shows only **Blocks**, **Turtles**,
and **Vertices** for geometry intersecting the camera frustum. The former floating
top-left counts are removed. These are view-volume counts, not totals loaded from
the server or pixel-perfect occlusion results: objects behind other objects (or
hidden by fog) may still count. Vertex counts use geometry position-attribute
entries per in-view instance/mesh, including turtle bodies; they are not unique
world-space corners, triangle counts, or GPU draw-call metrics. Grid and GUI
helpers are excluded. Counts are sampled at most four times per second and update
without resetting the camera. `yarn test:viewport` verifies instance/model counts,
camera changes, hidden geometry, and empty scenes.

## Wire protocol and integration points

All turtle packets use `{"message": "...", "data": {...}}` on
`/computer/ws`, authenticated with the enrolled credential in the Authorization
header. Minecraft IDs are metadata, not authentication or global identity:

| Message | Data / behavior |
| --- | --- |
| `register` | `label`, `type: "turtle"`, integer `x/y/z`, cardinal `direction`; receives `registered` |
| `position` | Integer `x/y/z`, cardinal `direction`, optional `turn_duration_ms`; sent after successful movement/turns |
| `heartbeat` | Current pose; receives `heartbeat` with server time |
| `block` | `name`, `x/y/z`, optional `direction`; updates the world, including air observations |
| `log` | `level: debug/info/warning/error`, `message`; stored and streamed |

Invalid packets receive an `error` response without crashing a healthy socket.
New registration is marked online immediately. Heartbeat expiry or disconnect
marks the turtle offline; an old socket cannot mark a replacement socket offline.
Successful movement clears stale block observations in the occupied cell.

`/client/ws` is a read-only event stream. The browser requests `progressive=true`:
it receives a small `devices` message containing `computers` and recent `logs`
first, without waiting for terrain. A complete `snapshot` with those devices/logs
and `blocks` follows, then `computer`, `block`, and `log` updates. Clients without
that parameter retain the original single-snapshot protocol.

The stream subscribes before preparing its snapshot. Live observations received
during preparation are kept in the existing bounded queue and replayed after the
complete snapshot, so a newer position/block cannot be overwritten by initial
state. Overflow or permission/session invalidation discards queued data and
forces resynchronization. Authorization is checked again before each send,
including after background preparation/encoding. Reconnects repeat this sequence.

Snapshot database reads and JSON encoding run in workers, not on the async server
request loop. Thus a large map does not hold up the account-profile/skin HTTP
requests. The browser loads its profile metadata and saved skin independently;
the explorer can show devices while the map loading badge is still visible.
This does not make the map itself paginated or move browser terrain meshing to a worker.

The browser normalizes the GLB model to fit a block and rotates it by the reported
cardinal direction. The model's front shows its facing, without an extra arrow. Focus moves the
camera to a selected turtle; routine telemetry does not reset the user's camera.

### Tick-paced turning

The model eases through live heading changes instead of snapping between cardinal
angles. The turtle measures each successful native turn's elapsed wall-clock time
with `os.epoch("utc")` and includes the latest `turn_duration_ms` in its telemetry.
This tracks slower/faster Minecraft execution **on every turn**, rather than
sampling browser packet spacing or waiting for a one-minute TPS poll. It is an
observed action-duration estimate, not a direct server TPS measurement.

The browser uses that duration per quarter turn, takes the shortest angular path,
and smoothly retargets from the current rendered angle if another turn arrives.
Heartbeats or duplicate headings do not restart the animation. New models start
at their reported heading. Old Lua clients without timing use a 400 ms fallback.
The validated hint is bounded to 1–60,000 ms and forwarded only in live events;
it does not add a database column or alter authoritative coordinates/pathfinding.
Network transit still adds delay: the browser receives a completed action, not a
tick-synchronized pre-announcement of an in-progress Minecraft animation.

Update the turtle Lua files and reboot to enable measured timing (preserve custom
configuration when reinstalling). X pauses exploration safely before the update;
R resumes its checkpoint afterwards. Browser-only updates animate turns but cannot
infer actual server pace from an old turtle client. `yarn test:orientation` checks
duration scaling, angle wrapping, retargeting, and fallback behavior; the browser
smoke test captures intermediate/final model frames and checks heartbeat stability.

### Deliberate boundaries

- **Authentication is now enforced.** See [the authentication guide](authentication.md)
  for bootstrap, enrollment, OIDC, organisation sharing, rate limits and deployment
  restrictions. Keep credentials out of logs and require HTTPS/WSS outside loopback.
- Event fan-out is in-process: run **one API worker**. Multiple workers/instances
  require shared pub/sub and connection ownership/heartbeat coordination.
- Position is dead-reckoned from successful turtle API calls, not GPS. Teleports,
  external relocation, and interrupted writes require manual position correction.
- Fuel telemetry and allowlisted remote explorer start/pause are available in the
  [device sidebar](device-explorer.md). Inventory telemetry and arbitrary remote
  shell execution remain outside this feature. Log retention is a row cap, not a
  time-based audit policy.

## Verification

```sh
docker compose exec backend python -m pytest
docker compose -f compose.yaml -f compose.dev.yaml run --build --rm --no-deps frontend yarn typecheck
docker compose -f compose.yaml -f compose.dev.yaml run --rm --no-deps frontend yarn test:state
lua tests/lua/controller_test.lua
```

The Lua tests mock CC:Tweaked APIs: movement/failure handling, file-write bounds,
log caps/colors/scrolling, heartbeats/reconnect, and idle boot. Actual Minecraft
terminal/network behavior still needs an in-game check.

`tests/frontend/live-browser-smoke.mjs` optionally tests an isolated API on
`127.0.0.1:18000`, Vite on `127.0.0.1:15173` (set
`API_PROXY_TARGET=http://127.0.0.1:18000`), and headless Chromium with remote
debugging on port 19222. It enrolls a simulated turtle, so use a disposable database
and account (`SMOKE_USERNAME`, `SMOKE_PASSWORD`). Set the test API's
`PUBLIC_BASE_URL=http://127.0.0.1:15173` to allow that test website's Origin.
Run it with Node 22+; `SMOKE_API`, `SMOKE_WEB`, and `SMOKE_DEBUGGER` override the
addresses. It verifies snapshot, live pose/logs, reconnect snapshot, focus, and
offline status, and captures `/tmp/opencode/cc-telemetry-smoke.png`.
