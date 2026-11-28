# Device explorer

The right-side panel contains a **React Arborist** file-explorer-style **Devices**
tree instead of the former turtle cards. It lists **enrolled turtles and other
ComputerCraft computers already supplied by the scoped live stream**. It does not
add peripheral discovery, filesystem access, or arbitrary shell execution.

```text
Devices
├─ Scout          #2 · Turtle · Online
├─ Base terminal  #7 · Computer · Online
└─ Turtle #11     #11 · Turtle · Offline
```

## Selection and diagnostics

The viewport toolbar shows your sign-in username and square Minecraft face at the
far right. Click the face for manual skin updates and the hat-layer preference;
see [Minecraft profile](minecraft-profile.md).

The palette icon beside Account/Login chooses the website theme. **Kanagawa
Dragon** is the default; Wave and Lotus are also available. See [Themes](themes.md)
for persistence and customization details.

A non-resizable account panel sits at the very bottom of the sidebar, beneath
diagnostics. It uses about **10% of the sidebar height**, with a 32 px minimum;
opening controls never expands it. Its world selector shows a placeholder cube
icon and the current world name. The popup lists authorized worlds with icons;
switching worlds preserves the dimension and reloads the scoped map, devices,
and personal folders. The right-aligned **Login** button opens the existing sign-in controls
when signed out. After login it becomes **Account**, opening the existing access
settings (including logout). The former floating Access settings button is replaced
by this entry point. Signed-out visitors see only an account sidebar, not private
devices, maps, logs, or a live world connection.

The old Explorer heading is replaced by an **icon-only view menu**, a **+ menu**
button beside it, and a **Search devices** field on the right. Icons use Tabler;
the accessible view popup shows both the icon and **Tree view**, currently its only
option. Additional viewing methods are reserved for later work, not
implemented alternatives. Search filters the local, authorized device tree by
name, ID (with or without `#`), and type. Matching ignores case and extra whitespace;
each space-separated term must match the same device. Parent folders are retained
for matching entries, and live updates refresh the results. Personal folders are
also searchable by name.

The + menu offers **Folder** and **Computer / turtle**. The latter opens the
existing Account enrollment controls; it does not create a fake device or bypass
enrollment. Folder inserts a new row with its name selected for inline editing,
not a separate form. Enter or leaving the field saves; Escape cancels an unsaved
draft or rename. Right-click a folder for **Rename** and **Delete**; **F2** also
starts renaming. Delete is only offered for empty user folders, never the Devices
root or enrolled devices. All current organizational folders are empty because
device assignment and nesting have not yet been implemented.

Folders are saved to
your account on the server, privately scoped to the organisation, world, and
dimension; they follow your account across browsers, even when devices are shared.
Names are trimmed, limited to 100 characters, and deduplicated using Unicode
normalization and case folding. Each account/view supports up to 100 folders.
This initial version creates **flat, empty organizational folders under Devices**,
not turtle filesystem directories. Creating, renaming, deleting, or selecting a
folder preserves device diagnostics.
Folders refresh on mount, view changes, window focus, and mutations, rather than
through WebSocket live synchronization. Failed loads offer Retry.

The API is `GET/POST /api/v1/explorer/folders?world_id=…&dimension=…`;
POST accepts only `{"name":"…"}`. `PATCH /api/v1/explorer/folders/{id}` renames
with the same body and scope query; `DELETE` removes the empty folder. Mutations
enforce account-private scope, CSRF, name validation, rate limits, and auditing.
Startup creates the folder table additively,
without resetting maps or exploration progress. Reinstall frontend dependencies
(`yarn install`) and rebuild the frontend after updating; this adds
`@tabler/icons-react`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-tooltip`,
and `@radix-ui/react-context-menu`.

Filtering does not change the selected device, its diagnostics, or its log filter,
even if the selected row is hidden. An empty result shows **No devices match your
search**. Clear the field (or press **Escape** while it is focused) to restore the
unfiltered tree. Search and the view selector are separate keyboard tab stops;
the tree retains its own navigation behavior.

- Expand/collapse the Devices root by clicking its row. Entries are ordered by
  server device ID. Compact **28 px, single-line** rows show a Tabler square-terminal
  icon, label (or fallback name), and a status dot instead of the former ID/type
  subtitle and status text. IDs and types remain searchable and available to screen
  readers; hovering the terminal icon also shows the type and ID.
  Status dots are **green for Online**, **grey for Offline**, and **amber for Unknown**.
  Hover or keyboard-focus a dot for its status tooltip. Unknown explains connecting,
  synchronizing, or reconnecting; offline does not invent a disconnect reason when
  none was reported. View/+ icons also have hover/focus tooltips; Escape
  dismisses them. Tooltips stay visible when hovered and render outside clipped rows.
  Alternating lighter/darker backgrounds separate device rows; selection uses a
  distinct green highlight and keyboard focus has an outline. Folder/device row
  backgrounds and highlights extend to the sidebar edges, while text/icons retain
  their padding and hierarchy indentation. Long lists are
  virtualized, so only visible rows (plus a small buffer) are mounted. The tree
  supports folder name editing and empty-folder deletion; dragging, dropping,
  device renaming/deletion, and multi-selection remain disabled.
- Select an entry to show **its diagnostics beneath the tree**: type, status,
  position, facing, and age of its last report. Turtles also show available planner
  status/reason and a **Focus** button for the map camera.
  **Double-click a turtle entry** (or press its Focus button) to smoothly pan/zoom
  toward its last reported position over about **0.8 seconds**, preserving the
  viewing direction. Single-click only selects; computer entries do not trigger
  camera focus. Dragging/zooming the map interrupts the animation, and another
  focus request retargets from the current camera pose. This is a one-time focus,
  not automatic camera following as new positions arrive.
  A compact 3D turtle preview (56–96 px wide), with tighter camera framing and only
  a small safety margin to avoid clipping during rotation, spins beside the
  information (one revolution in about 30 seconds). It is
  decorative, not the turtle's reported heading. Computers do
  not show this preview. It remains beside the text in narrow sidebars. It pauses when offscreen
  or the page is hidden, and stays
  still when the browser requests reduced motion. The preview shares the existing
  model asset and uses a low-resolution, demand-rendered view capped at 30 updates
  per second; it does not add objects to the world or its statistics.
- Device selection filters the bottom log panel. **All devices** restores combined
  logs and clears the selected-device diagnostics. Selecting a turtle in the 3D
  viewport uses the same selection as the tree and log panel.
  The name tag above each turtle is also interactive: **click** to select it,
  or **double-click** to smoothly focus/zoom the map on it, just like the tree.
  Tags are keyboard-focusable buttons, with a visible focus outline; Enter/Space
  selects without moving the camera. Clicking a tag does not start a map drag.
  Turtle diagnostics also include a read-only **Teleport to turtle** text field
  beneath the preview/details, containing `/tp @s x y z` at the latest reported
  position. Focus it to select the command for copying, then paste it in Minecraft
  while in the turtle's dimension (with the necessary command permissions).
  Offline turtles use their last known position. This does not execute a command
  from the website or grant any new permissions.
- No device is implicitly chosen when the panel opens. If a selected device
  disappears from the current view, the panel says it is no longer available rather
  than displaying stale diagnostics or silently selecting another device.
- During a live-stream outage, entries show **Unknown**, not an inferred current
  Online/Offline state; displayed positions remain last known.

The explorer (search/view controls and tree) defaults to **one quarter of the sidebar's usable
height**, with diagnostics using the remaining three quarters, excluding the divider.
Drag the horizontal divider between them to change that split. The focused divider
also supports **Up/Down** (10 px, or 50 px with Shift). **Double-click** it or press
**Home** to restore 25%. The preferred percentage is remembered in browser storage
and scales with sidebar/window resizing; minimum panel sizes prevent either section
from disappearing.

The existing sidebar width/overall layout resize handles remain available. Explorer
and diagnostics have independent scrolling so long device lists or diagnostic
messages do not push other panels out of view. The stacked layout is retained on
narrow screens; very short explorer panes can scroll their header/tree together.

## Remote explorer controls

Select a turtle, choose **World explorer** under **Run program**, and click **Run**
to start/resume the existing server-led explorer. **Pause** requests safe cancellation
between actions; it is not an immediate interrupt of an in-flight native movement
or HTTP request. Local **R/X/Q** still work. Boot remains idle and reconnecting does
not automatically start exploration. No maps or exploration checkpoints are reset.

The dropdown is an allowlist, currently containing only World explorer. It is not
a filesystem browser or a way to run arbitrary Lua/shell commands. The turtle's
existing worker handles both local and remote starts, preventing concurrent movement;
starting again while already exploring does not restart the job. Busy/manual movement
and an explorer that is still stopping cannot be replaced by another start.

Update the turtle with **Q → `update.lua` → `reboot`** first. The dashboard advertises
protocol support and current `idle`/`exploring`/`pausing`/`busy` state in live telemetry.
Older installations remain visible but their program controls are disabled with an
update hint. Non-turtle computers do not show these controls. Capability/state is
connection-local, not a new database column; after a server restart or replacement
connection the turtle must register again before remote control is enabled.

Only the owner or a user with organisation **shared control** may issue commands,
and the turtle must be visible in the current organisation/world/dimension. Visibility
alone does not grant control. The server checks the session, CSRF token, scope,
permission, device type, and live capability; UI button disabling is not the security
boundary. Requests are rate-limited and audited.

The server sends a bounded, expiring request to the current socket and waits for a
matching turtle acknowledgement. The UI distinguishes **start accepted** from an
already-running job, busy/unsupported devices, and unconfirmed delivery. Offline
commands are never queued or replayed after reconnect. Only one request can await
acknowledgement per turtle. IDs are connection-fenced and duplicate IDs are handled
without launching a second worker. A remotely launched worker also stops if its
connection changes; an accepted start that has not reached the worker is cancelled
rather than waiting for a replacement connection. Requests expire after five seconds; keep the
backend and Minecraft host UTC clocks synchronized. If acknowledgement times out,
the outcome is **unknown**, not proof that nothing started: check the turtle/live
status before retrying. There are no automatic frontend retries.

The typed API is `POST /api/v1/computers/{id}/program?world_id=…&dimension=…`, with
`{"program":"explorer","action":"start"}` or `"pause"`. Additional fields/programs
are rejected. The older arbitrary `/execute` endpoint still returns HTTP 501.
Like live event fan-out, command delivery currently requires a single API worker.

## In-game clock

A text clock sits immediately left of the viewport gyroscope, aligned with its
top, displaying lowercase 12-hour time such as **12:00 pm**. Its background, border,
and rounded corners match the cube menu beneath the gyroscope. Each view randomly
chooses one online turtle with fresh time reports from the current authorized
world/dimension and keeps that source until it goes offline, disappears, or its
reports become stale. A replacement is chosen randomly; terminals are never sources.
Hover or focus the clock to see its time turtle. The hoverable popup contains a
link that selects the turtle's explorer diagnostics and focuses the map on it.
It also supports click/touch, Tab to the link, and Escape to dismiss.
The compact clock uses a 24 px height and a small optical baseline correction
to centre its visible digits. If no turtle link is available, the source popup
is hidden (including an already-open popup when its source disappears).
The interactive source popup uses `@radix-ui/react-popover`; install updated
frontend dependencies and rebuild when upgrading.
Reports come from ComputerCraft `os.time("ingame")` during registration, position
updates, and heartbeats. Update a device with **Q → `update.lua` → `reboot`** to
enable this telemetry.

The display uses actual reported game time, not the browser's local time or an
assumed Minecraft tick rate (so paused servers, time commands, and altered daylight
cycles are not extrapolated). It refreshes with telemetry, normally every five
seconds. Without a report in the last 30 seconds, an online source, or a live world
stream, it shows **--:--**. Reports are connection-local and cleared on disconnect
or replacement; no database migration or map/exploration reset is required.

## Turtle fuel

Turtle diagnostics include **Fuel** (last reported level, **Unlimited**, or
**Unknown**) and **Time left**, an approximate exhaustion time at the recent
real-time fuel-use rate, not Minecraft tick speed. This is not the exploration
job's duration: pausing, stopping, or returning home can stop consumption earlier.

The selected turtle needs at least ten seconds of observed consumption before an
estimate appears. History is limited to roughly a minute and 62 samples, and is
discarded on selection changes, refuelling, or disconnects. Idle turtles show
**No recent fuel use**; stale telemetry suppresses predictions. Resuming movement
collects a fresh rate rather than reusing a pre-pause estimate. Fuel remains a
last-known reading while offline, but the time estimate is unavailable.

Updated Lua reports fuel in registration, position, and heartbeat messages.
Reinstall/update the turtle controller for idle/manual/refuelling reports.
Existing server-exploration RPCs already report fuel during exploration. Older
clients without fuel remain supported and show **Unknown**.

Backend startup adds a nullable JSON `computer.fuel` column to existing databases
with an idempotent additive migration. It does not reset maps, jobs, or accounts.

## Keyboard controls

React Arborist manages tree navigation and virtualization with a single tree tab
stop and programmatic row focus. Enter keeps the existing select/toggle behavior
rather than starting a rename; keyboard selection never zooms the map:

| Key | Action |
| --- | --- |
| Up / Down | Navigate visible rows; focusing a device selects it |
| Right on Devices | Expand the root, or enter its first child if already expanded |
| Left | Return from a device to Devices; collapse when already on the root |
| Home / End | Go to the first/last visible row |
| Enter / Space | Select a device or toggle the root |
| F2 on a user folder | Edit its name inline |

While editing a folder name, Enter saves and Escape cancels; tree navigation
does not intercept the input's cursor keys. The context menu also supports the
keyboard context-menu key/Shift+F10 on a focused folder.

The selected device's Focus button and log controls remain separate keyboard targets.

## Access and future scope

Visibility still follows existing ownership, organisation sharing, world, and
dimension rules on the server. The tree introduces no new control permissions and
does not expose filesystem or peripheral information.

Files, attached/network peripherals, and peripheral actions need further planning;
there are no placeholder children implying they already work. A fully interactive
terminal remains separately tracked in [the TODO list](TODO.md).

## Verification

The frontend build/typecheck and existing state tests remain applicable. The
frontend-only browser fixture checks mixed device types, selection, diagnostics,
log filtering, turtle focus, keyboard navigation, live updates, unavailable/empty
states, alternating row colors, selection contrast, long-label truncation,
virtualized list navigation, run/pause acknowledgement feedback and failure states,
and mobile layout. It also compares rendered preview images to check real
rotation and reduced-motion stillness, and checks that offscreen previews pause:

```sh
node tests/frontend/device-explorer-smoke.mjs
```

Run with Vite on port 15173 and a separate Chromium instance exposing remote
debugging on port 19222. The fixture uses synthetic devices and does not contact
the backend. The optional authenticated `live-browser-smoke.mjs` also uses the new
tree selection before checking live diagnostics and focus.

React Arborist and its required React DnD peers are frontend dependencies. After
updating this checkout, local development needs `yarn install` in `frontend/`;
Docker users must rebuild the frontend image (`docker compose up -d --build frontend`).
No turtle controller update or database migration is needed for this UI change.
