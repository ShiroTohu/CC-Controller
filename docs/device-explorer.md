# Device explorer

## World animation timing

World settings includes **Turtle animation → Tick speed (ticks/second)**,
defaulting to **20**. Owners/admins can save a value between 1 and 1000; it is
persisted per world and shared with its viewers. Lower values render slower
movement/turns; higher values render faster. This is a visual TPS setting, not
Minecraft's random-tick-speed gamerule and not a command-rate control.

Translation and rotation use frame-rate-independent, critically damped smoothing
with an eight-tick nominal step (400ms at 20 TPS). New telemetry retargets from
the current rendered pose and velocity rather than resetting an animation.
Manual follow uses that same rendered position, so the camera and turtle do not
chase different targets. Offline snapshots, jumps over 64 blocks, and resumed-tab
backlogs snap to authoritative state instead of replaying old movement. Logical
coordinates, device commands, acknowledgement limits and map observations are
unchanged. Existing worlds receive 20 TPS through an additive migration.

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

The explorer view menu offers **Tree view** (private folders) and **By type**
(collapsible **Turtles** and **Computers** groups, each sorted by device ID).
Switching views preserves selection and search without changing folder membership.
Drag-and-drop folder moves are only available in Tree view. Creating a folder
returns to Tree view automatically.

An online turtle running a Mining, Build, or Pathfinding job shows the job’s
icon just left of the eye control. Hover or focus the icon for the job name.
Double-click a job or choose **Frame job** in its context menu to zoom to its
work area. Submitted Build jobs show progress and controls under the **…** button.
To delete a saved job, right-click it and choose **Delete job**. Pause Pathfinding
first; Mine and Build must be finished or cancelled. Build and Mining drafts
also have a delete action in their right-click menus.

In the viewport, **C** selects the chunk selector and **B** selects the regular
cursor. These shortcuts do not run while typing, opening menus/dialogs, manually
controlling a turtle, or viewing the editor/log manager.

Cursor-mode left-drag selects a screen-space rectangle of turtles in the viewport;
Shift-drag adds them to the existing selection. Explorer selection and group controls
reflect the result immediately. Other computers remain selectable through the tree.

At wide zoom, nearby turtle labels share a count badge. Groups that are far
apart on screen stay separate, and selected turtles keep their own labels.
Hover a badge for the online count, click to pick a turtle, or double-click
to frame the group. Zooming in brings individual labels back.

A fixed 38px vertical icon rail runs down the left of only the lower turtle
preview/diagnostics pane, without
a resize handle. **World** replaces the lower viewer with world settings, and **Filter**
opens the block-type filter. These share a group; the **Turtle** cube sits below a gap in its own group
and focuses the selected-device diagnostics. The device list above stays full-width;
the rail stays the same width on mobile.

World settings currently provides a background color using React Aria Components:
a keyboard-accessible saturation/brightness area, hue slider, and labeled hex field.
**Use theme color** is enabled by default and follows theme changes. Disable it
to choose a custom hex color for the viewport background and fog. The custom color
survives pane/workspace switches in the current session, and resets when changing
account, world, or dimension. The bottom world selector still switches worlds.

**Worlds & servers → Create world** opens a name field with Create/Cancel actions.
Organisation owners/admins can create a world; members see the action disabled.
Successful creation selects the new world in `minecraft:overworld`, and retains
the existing world list. Errors preserve the draft name. This creates a controller
world entry, not a Minecraft save or server.

An optional **Minecraft server address** (`hostname[:port]`, default port 25565)
can be entered during creation or edited by owners/admins in World settings.
World rows and the selected-world button show its Java server-list icon, with a
cube placeholder when no icon is available. Queries are server-side, bounded to
three seconds, cached for five minutes, and restricted to public IP addresses
(including DNS results); LAN/loopback servers currently use the placeholder.
No external icon service is used. Existing maps are preserved by an additive
database migration. DNS SRV discovery and IPv6 address literals are not supported.

The block filter lists known block types and counts from the currently streamed
world/dimension. Its rows use the explorer's alternating theme colors, hover,
selection accent, and keyboard-focus outline. It includes terrain outside the viewport.
Search narrows only the
list. With no checked types, all blocks stay fully opaque and inspectable. Once
any types are checked, other types render at 10% opacity and are ignored by block
picking, allowing inspection of selected blocks behind them. **Show all blocks**
clears the filter. Selection survives pane/workspace changes but is session-only
and resets across accounts, worlds, and dimensions. New observations update the
list; selected types with no remaining observations stay listed with count zero.

The **Sort** button offers **Most blocks first** (the default), **Fewest blocks first**,
**Name A–Z**, and **Name Z–A**. Count ties use alphabetical order. Sorting and
search never change selection or viewport opacity; live count updates reorder the list.

After sign-in, profile/skin requests run independently and the stream sends an
early device list before the terrain snapshot. The explorer is usable for
selection while the map is loading; control actions remain unavailable until
the complete world snapshot is synchronized. Map completion preserves selection.

The viewport's left-hand **File / Edit / View** menus provide manual JSON backups
and imports, account settings, explorer focus, gizmo labels, and themes. See
[World backups](world-backups.md) for ID collision warnings and restore safety.

The viewport toolbar shows your sign-in username and square Minecraft face at the
far right. Click the face for manual skin updates and the hat-layer preference;
see [Minecraft profile](minecraft-profile.md).

After **File / Edit / View**, a vertical divider separates a single-selection
**Viewport / Code editor** group. Viewport is selected initially, and the chosen
button uses the theme's highlight color. **Code editor** replaces the 3D viewport
area with `@uiw/react-codemirror`; the toolbar, sidebar, and logs stay available.
See [Code editor](code-editor.md) for local-draft behavior and limitations.

The toolbar's **View → Theme** submenu chooses the website theme. **Kanagawa
Dragon** is the default; Wave and Lotus are also available. See [Themes](themes.md)
for persistence and customization details.

The right side of the top toolbar contains one grouped **username and Minecraft
face** button when signed in, with no separate Account button. Its full area,
including the gap, opens the profile/logout menu. **File → Settings** opens
account and controller settings. The sidebar has no account bar or theme selector.
Its bottom **world/server strip** occupies **1/15 of the sidebar height**, with a
28 px minimum for short mobile layouts. It shows a cube and the current world.
Clicking it slides a chooser up over the **entire sidebar**, leaving the map and
logs untouched. The chooser shows the connected controller server and authorised
worlds, with search and a current-world checkmark. It does not invent connections
to other controllers. Selecting a world closes the chooser, preserves the
dimension, and reloads the scoped map, devices, and personal folders. Escape or
the close button dismisses it; covered explorer controls are inert while open.
The chooser scrolls on short screens and respects reduced-motion preferences.
The strip is disabled when signed out. The right-aligned **Login** button opens the sign-in modal
when signed out. After login it is replaced by the grouped username/avatar
button. When signed out, the toolbar's account area shows only
**Login**: no Minecraft face, username, or world selector. Signed-out visitors keep the explorer, diagnostics, logs,
toolbar, footer, and resize handles, with an empty viewport and zero geometry
counts. The login modal opens automatically on arrival, logout, or session
expiry, offering password and/or single sign-on according to the server's login
mode. The hero image sits above the Radix-based sign-in and account-recovery
forms on every screen size, with a version badge at its top right. The footer
also shows the version on the right. Both use `APP_VERSION` in
`frontend/src/renderer/src/lib/appVersion.ts` (currently `1.0.0`). The bundled
hero is an optimized WebP copy of the supplied original, now kept at
`frontend/src/renderer/src/assets/source/hero-image.png`.
Escape, the close button, or the backdrop dismisses the modal; the toolbar Login
button reopens it. No private world connection or folder
request is started until sign-in; logout/session expiry clears private contents
while preserving the saved panel sizes.

The old Explorer heading is replaced by an **icon-only view menu**, a **+ menu**
button beside it, and a **Search devices** field on the right. Icons use Tabler;
the accessible view popup shows both the icon and **Tree view**, currently its only
option. Additional viewing methods are reserved for later work, not
implemented alternatives. Search filters the local, authorized device tree by
name, ID (with or without `#`), and type. Matching ignores case and extra whitespace;
each space-separated term must match the same device. Parent folders are retained
for matching entries, and live updates refresh the results. Personal folders are
also searchable by name.

The + menu offers **Folder**, **Add turtle**, and **GPS**. GPS opens a themed Radix
setup dialog with the official CC:Tweaked guide, host/modem/chunk-loading
requirements, and a copyable `gps locate` test command. It uses the current
world/dimension as context only; it does not register hosts, issue enrollment
keys, create devices, or change the turtle's position tracking yet.

Add turtle opens a Radix modal
and immediately generates one enrollment key for the current account, world and
dimension using the existing authenticated `POST /api/v1/enrollment-keys` API.
The modal also includes a read-only, copyable **Install command** field:
`wget run <API URL>/install.lua <API URL>`. Its editable **Controller API URL**
must point to this controller's API as reachable from Minecraft. Known Vite
development ports 5173/5174 default to port 8000; hosted deployments default to
their origin, and `VITE_CONTROLLER_API_URL` can provide an explicit build-time
default. Changing the URL updates only the command, not the connected account or
enrollment key. Credentials, query strings, fragments, spaces and quotes are
rejected. Run the command in the turtle's shell, then `reboot`; existing
controller configuration is preserved on reinstall. No key is embedded in the
command or URL.

The key is read-only and selectable, with a copy icon inside the right end of the
input. The **World** selector immediately below defaults to your active world and
offers your authorised worlds without switching the workspace. Selecting another
world generates a fresh key bound to that world (and the current dimension),
clearing the previous displayed key while waiting. Older issued keys retain their
original binding until used, expired, or revoked through Account settings.
Press **E** on the turtle, paste
the key, then press **Enter**. Keys are single-use and expire after 30 minutes.
Failures have an explicit Retry action; expiry clears the displayed key and
offers a new one. Closing, changing world/dimension, or signing out removes the
secret from the modal, and late replies are ignored. Keys are never stored in
browser storage or placed in URLs. Closing does not revoke an already-issued
key; existing Account controls can revoke unclaimed keys. No fake device is
created and the turtle still has to redeem its key. No turtle protocol/backend
change is needed for this modal.

Folder inserts a new row with its name selected for inline editing,
not a separate form. Enter or leaving the field saves; Escape cancels an unsaved
draft or rename. Right-click a folder for **Rename** and **Delete**; **F2** also
starts renaming. Delete is only offered for empty user folders, never the Devices
root or enrolled devices. Move devices and jobs out before deleting a folder.

Folders are saved to
your account on the server, privately scoped to the organisation, world, and
dimension; they follow your account across browsers, even when devices are shared.
Names are trimmed, limited to 100 characters, and deduplicated using Unicode
normalization and case folding. Each account/view supports up to 100 folders.
These are **flat organizational folders under Devices**,
not turtle filesystem directories. Creating, renaming, deleting, or selecting a
folder preserves device diagnostics.
Drag a device or job onto a folder to move it there, or onto **Devices** to move
it back to root. Dragging a selected row moves the selection; dragging an
unselected row moves only that item. Valid destinations are highlighted.
Folders cannot themselves be dragged or nested. Clear search before dragging;
use **Move to folder** in the job’s context menu or the device selection controls
as a keyboard alternative.
Moves persist privately per account/world/dimension, including for visible shared
devices and jobs without control permission. Draft placement follows the local
draft, and the Explorer uses the same folder when the draft is submitted.
Moves do not change turtle assignments or job progress. Failed moves leave the tree
unchanged and show an error; moves are disabled during folder editing/mutations.
Folders refresh on mount, view changes, window focus, and mutations, rather than
through WebSocket live synchronization. Failed loads offer Retry.

The API is `GET/POST /api/v1/explorer/folders?world_id=…&dimension=…`;
POST accepts only `{"name":"…"}`. `PATCH /api/v1/explorer/folders/{id}` renames
with the same body and scope query; `DELETE` removes the empty folder. Mutations
enforce account-private scope, CSRF, name validation, rate limits, and auditing.
Folder responses include visible `computer_ids` and `jobs`. `POST /api/v1/explorer/folders/move`
accepts `{"computer_ids":[2,11],"jobs":[{"kind":"pathfinding","id":5}],"folder_id":3}`
(or `null` for root), with the same scope query. It validates the destination
and up to 250 devices and saved jobs before moving them atomically.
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
  supports folder name editing, empty-folder deletion, and device drag/drop;
  device renaming/deletion remain disabled.
- **Ctrl-click / Cmd-click** toggles individual devices or jobs. **Shift-click**
  selects a contiguous visible range without opening another job. An ordinary
  click selects the row; opening a Build or Pathfinding job keeps the selected
  turtles available in Turtle details. Root and folder rows are not selectable.
  Shift+Up/Down extends a keyboard range; Ctrl/Cmd+A selects the visible rows.
  Filtering preserves hidden selections.
  Ctrl/Cmd-click also works on map turtle bodies and name tags; map clicks without
  Ctrl/Cmd select one turtle (Shift ranges apply to the explorer).
- Multiple selected devices show a selection summary and their combined logs.
  When every selected device is a turtle, the common **Run program** dropdown and
  **Run all / Pause all** controls apply to the explicit selection at click time.
  All selected turtles must be online, support remote programs, and be controllable
  by the current account; otherwise shared controls explain why they are disabled.
  Mixed computer/turtle selections have no shared turtle program control.
  Teleport commands, file browsing, and individual previews/diagnostics require a
  single selection. Removed devices are pruned without choosing another device;
  world/dimension/account changes and logout clear the selection.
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
  position. Use the copy icon inside the field's right edge (or focus the input to
  select it manually), then paste it in Minecraft
  while in the turtle's dimension (with the necessary command permissions).
  Offline turtles use their last known position. This does not execute a command
  from the website or grant any new permissions.
- No device is implicitly chosen when the panel opens. Devices that disappear
  from the current view are removed from selection rather than displaying stale
  diagnostics or silently selecting a replacement.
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

## Turtle terminal

The resizable bottom panel has **Logs** and **Terminal** tabs. Select one turtle
you own, open Terminal, and enter a ComputerCraft shell command such as `ls`.
The turtle runs the command and returns its text output privately to that tab.
The command is separate from the device log, and commands are never queued or
retried. Changing the selected turtle clears that terminal's visible history.

Terminal requires an up-to-date controller and an idle turtle. It does not
pause or resume exploration, Mine, Build, routes, or manual control. Each
command has a time limit at a cooperative yield; an in-flight turtle action
is allowed to finish. Programs that need keyboard input, such as `edit` or the
interactive `lua` prompt, are not supported. The controller server relays the
command; it runs with the turtle owner's normal ComputerCraft permissions.

## Rename devices and jobs

Right-click a turtle or a Mining, Build, or Pathfinding job in the Explorer and
choose **Rename**. Renaming a turtle updates its display name in the controller,
including after it reconnects. Renaming a job keeps its assignment, geometry,
and progress. A draft's name carries over when you submit it.

## Remote explorer controls

Create a **Pathfinding** job, apply its bounds, and assign one or more turtles
through **Assign to** in Turtle details. With several turtles selected, choose
the shared job and click **Assign all**. If any turtle cannot change its
assignment, none are changed. Open the job from Explorer, choose an
assigned turtle in the Pathfinding sidebar, and use the left toolbar to start
or pause it. Only one assigned turtle runs the job at a time. Assignment itself
never starts exploration.

**Pause** requests safe cancellation between actions; an in-flight movement or
HTTP request can finish. Local **R/X/Q** still work. Boot remains idle and
reconnecting does not automatically start exploration. The turtle's worker
handles both local and remote starts to prevent concurrent movement.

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
`{"program":"explorer","action":"start"}` or `"pause"`. Shared Pathfinding
controls include `pathfinding_job_id` to check that the turtle is still assigned
to the chosen job. The older arbitrary `/execute` endpoint still returns HTTP 501.
Like live event fan-out, command delivery currently requires a single API worker.

Group controls use `POST /api/v1/computers/program-batch?world_id=…&dimension=…`
with `{"computer_ids":[1,2],"program":"explorer","action":"start"}` (or `pause`).
Selections are bounded to 50 distinct IDs. The whole selection is authorised
before any command is sent, then requests use the existing fenced protocol with
at most four deliveries in flight. Rate limits and per-device audit events still
apply. This is not an atomic operation: each turtle's acknowledgement or error is
reported separately, including partial success and unknown timeout outcomes.
Changing selection does not cancel already submitted commands. Rebuild/deploy the
backend and frontend; existing remote-program-capable turtles need no Lua update.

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
## Delete a turtle

Right-click a turtle row and choose **Delete turtle**, or use the red **Delete
turtle** button in its diagnostics panel. Both open the same confirmation dialog.
Deleting disconnects the turtle and removes its controller record, credentials,
planner state, logs and folder membership. Saved map blocks and the physical
Minecraft turtle are preserved. A deleted turtle needs fresh enrollment to reconnect.
The action is shown for the owner; the API enforces management permissions and
the current world/dimension. Failed requests remain in the dialog for retry.

GPS hosts have the same red **Delete GPS host** action in their row menu and
diagnostics panel. Removing a host clears only that host's enrollment and layout
metadata; other hosts and map blocks remain. Its local GPS broadcaster may keep
running after removal: stop the host program on the computer to turn it off.
GPS rows use red as a readiness warning, not a permanent group color. With a live
connection, four online hosts per managed setup, and confirmed configuration,
the GPS group and host rows use normal explorer styling. Missing/offline hosts,
unconfirmed changes or a lost live connection restore the warning. This indicates
controller readiness; `gps locate` in Minecraft still verifies the radio fix.
