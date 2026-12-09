# Turtle mining plan

Status: **Mine, Search, Quarry, and separately approved access corridors are
implemented. Real in-game verification is still pending.** Mining jobs are
opt-in; see [Mine setup](../README.md#set-up-mine) for loader configuration.
Shulker packing and temporary tool swaps are not implemented.

## Mining viewport follow-up

These editor controls are implemented. The local preview uses a simulated
world; verification with a real Minecraft turtle is still pending. See the
[viewport implementation plan](mining-viewport-implementation.md) for delivery,
contracts, and implementation defaults.

- **Cube overlays:** Draw mining cubes with a red outline and a translucent red
  fill. Add parallel diagonal hatch lines in the same red as the outline.
  Use a single direction, not crosshatching, and keep the terrain inside legible.
- **Contextual mining tools:** Click **Mine** on the viewport toolbar to start
  an empty draft and enter Mining Mode.
  Open **Mining** in the device panel to work with existing drafts.
  In **Mining Mode**, show **Add cube**, **Scale**, and **Loop Cut** in the
  mining tool group.
- **Block-type eyedropper:** Show an eyedropper icon instead of the visible
  **Eyedropper** label. Keep a tooltip and accessible name. The button still
  samples a block type for the active cube's filter.
- **Loop Cut:** Activate it from the tool group or with **Ctrl+Shift+R** while
  editing a mining cube. Use a crosshair cursor. Target an edge when the pointer
  is near it in the viewport; the operator doesn't have to hit the outline
  exactly. Hovering previews the cut without changing the draft. A vertical
  edge gives a horizontal cut, splitting the cube into upper and lower pieces.
  An edge running along X or Z gives a vertical cut perpendicular to that edge.
- **Multiple cuts:** Start with one midpoint cut. While targeting an edge,
  scrolling up adds cuts and scrolling down removes them instead of zooming.
  Space cuts as evenly as the block grid allows, keeping every resulting cube
  at least one block thick. Left-click commits the preview; **Escape** or
  **right-click** cancels it and restores the normal cursor. The resulting
  cubes stay independently editable in the same draft and inherit the original
  cube's block-type policy. Splitting preserves the selected volume without
  gaps or duplicate cells.

### Object Mode and Mining Mode

The mode switch applies to the world viewport:

- **Object Mode:** Click an editable mining area to select it and enter
  Mining Mode. **Mine +** creates an empty draft and enters Mining Mode.
- **Mining Mode:** All visible editable areas remain available. Click a
  different area to switch the selection and edit its shapes. Clicking empty
  space clears the selection while keeping Mining Mode active. Use **Paint
  blocks** and **Keep blocks** to edit exact coordinates in the selected area.

The **Object Mode / Mining Mode** dropdown is above the viewport's vertical
tool rail. **Tab** switches modes when the viewport has focus, even without a
selected mining area. Returning to Object Mode keeps any current selection.
Forms and panels retain normal Tab navigation. Selecting a submitted job in
the Explorer opens its status and controls.

Creating or editing a draft does not start a turtle; review and confirmation
remain separate.

### Extrusion

In Mining Mode, **Face Select** is next to the mode dropdown.
Hover over a face on the active shape to highlight it, then click to select
it. Press **E** to preview an extrusion of the selected element. While
extruding, press **X**, **Y**, or **Z** to constrain movement to that world axis.
Snap vertex positions and movement to the block grid. A face can extend its
full footprint. When extruding an edge, the faces attached to it stretch with
the edge.
Proposed: reuse Loop Cut's left-click to commit and **Escape** or **right-click**
to cancel.

In **Vertex select**, select several vertices and press **F** to fill the
boundary with a face. Filling a face edits the draft geometry. Before a job
can be confirmed, the geometry must describe a solid mining volume. How
single-vertex extrusion changes that geometry remains open.

**Proposed calculation for slopes:** Use each block's center to decide whether
it belongs to the closed volume. Include centers inside or exactly on its
surface. A 45° slope rises one block per horizontal step, giving the expected
staircase. The same rule applies at other angles. Show the resulting block
selection in the preview and use that exact selection for job confirmation.

### Mining preview display

Add a separate control group next to the viewport appearance selector while
editing a mining job:

- **Shape:** Show the overall volume being edited, including smooth sloped
  faces, with its red outline, translucent fill, and diagonal hatching.
- **Blocks:** Show the exact Minecraft blocks included by that geometry,
  including the stepped outline along slopes.

Switching between these views changes the overlay only. It doesn't change
the camera, viewport appearance, or job targets.

### Use cubes for Search and Quarry

Move **Search** and **Quarry** into the Mining panel and use the same cube
drafts for their boundaries. Both exclude exact **Keep blocks** coordinates.
Search surveys those volumes; Quarry keeps its top-down sweep. Retire the
standalone **Chunk select** tool once both new entry points are usable. An
optional **Snap to chunk boundaries** control could preserve exact 16×16
alignment if it proves useful in practice.

## Next mining viewport improvements

Design notes from the preview review. These changes are planned for a
frontend-only iteration in the simulated preview. Make the viewport,
selection, and editing interactions work locally so they can be tried in
the browser. Leave mining APIs, server-side job behavior, and Minecraft
turtle code outside this iteration.

- **Start with an empty draft.** **Mine** enters Mining Mode without placing a
  default cube. A plus badge on the lower right of its toolbar icon marks
  it as the action for adding a job. Keep the draft out of the Device
  Explorer until the user adds their first cube. A cube preview on its
  own does not count.
- **Allow multiple shapes per job.** The toolbar's **Add Cube** places an
  editable cube immediately at the camera target. The Mining panel's
  **New cube preview** still lets the user set exact bounds first. Each cube
  remains a distinct shape when resized, moved, or extruded.
- **Offer Face Select and Cube Select in Mining Mode.** Face Select picks a
  face to move or extrude. Cube Select picks an entire shape, including
  after it's been extruded. Leave Edge and Vertex modes out for now.
- **Loop Cut subdivides the selected shape.** A cut adds editable faces
  without creating a separate shape or changing which blocks it covers.
- **Group the mining edit tools.** Move tools such as **Extrude** slightly
  lower on the viewport's vertical toolbar. Leave a visible gap above them
  so they read as a separate group from the main tools.
- **Bring back Chunk Select inside the Mining tool group.** Add a menu there
  instead of restoring a standalone viewport tool. Reuse the old chunk brush:
  click or drag to toggle whole 16×16 chunk footprints, and hold **Shift**
  to fill a rectangle from the last painted chunk. The preview uses the same
  animated hatch as cubes and extends from Y −64 to the build-height limit.
  Adjacent chunks share a continuous outline. Press **Enter** or choose **Add
  Chunks as Shapes** to add them to the current draft in one Undo step.
  Rectangular selections become cubes, irregular footprints keep their
  outline, and disconnected groups become separate shapes. Move, Scale,
  Face Select, and Extrude work on the resulting geometry. Full-height
  shapes may need resizing before review under the existing job limits.
  **Paint blocks** remains the tool for individual blocks.
- **Add Move alongside Extrude.** With a face selected in Mining Mode, press
  **G** to grab and move it. The adjoining faces adjust to reshape the
  volume without adding new geometry.
- **Keep the mode dropdown visible.** The **Cursor** tool returns to Object
  Mode. Hovering over a draft in Object Mode highlights it; a single click
  enters Mining Mode with the clicked face selected in Face Select.
- **Show draft rows in the existing [Device Explorer](device-explorer.md) tree.**
  The Explorer tree is the only place that lists jobs for selection. Remove the
  job picker from the Mining panel and use that panel for the selected job's
  settings, review, and controls. Clicking a shape in the viewport updates
  the same selection as clicking its job in the Explorer.
- **Remove a selected cube in Mining Mode.** In Cube Select, use **Remove
  Cube** in the selected shape's right-click menu. It removes only that
  shape and can be undone. Right-click still cancels an active tool
  preview. Before confirmation, the job needs at least one shape and all
  its shapes must be closed. When the user tries to leave Mining
  Mode, highlight open boundaries where faces need to be filled.
- **Delete a draft from the Explorer.** Put **Delete Draft** in the draft's
  right-click menu. On a selected draft, delete the selected drafts as a
  group; on an unselected draft, delete only that draft.
- **Undo and Redo.** Keep an edit history for each draft.
  Undo and redo committed geometry changes, including adding or removing
  cubes, resizing, moving or extruding a face, and Loop Cut. Cancelled previews
  do not add history entries. With the viewport focused, use **Ctrl+Z** to undo
  and **Ctrl+Shift+Z** to redo (**Cmd** instead of **Ctrl** on macOS). Keep
  the usual text undo and redo shortcuts in form fields.

### Explorer selection and bulk actions

- Move **Mining** to the object group of the device selector rail, below
  **Inventory**, so the turtle details and inventory icons stay together.
  Show **Mining** only when at least one mining job is selected.
- Use **Shift-click** to select multiple mining jobs in the Explorer. In the
  Mining panel, list the actions available to every selected job, such as
  **Start**, **Stop**, or **Pause**.
- Allow turtles and mining jobs in the same selection. Show **Turtle
  Details** when a turtle is selected. Bulk mining actions apply only to the
  selected mining jobs.
- Completed and cancelled Mine and Quarry jobs have a right-click **Remove
  from Explorer** action, with bulk removal for a selection. This hides them
  in this browser; server job history remains intact.
- Drafts and confirmed mining jobs are visible in the viewport by default.
  The eye on each mining row toggles its overlay without changing the selection.

### Follow-up viewport shortcuts

- Use the app’s dropdown treatment and a leading icon for the mode switch.
  Use Cube and Face icon toggles styled like the viewport appearance selector.
- Move and Scale affect the whole shape in Object Mode and Cube Select,
  or just the selected face in Face Select. Toolbar buttons and
  **G** / **S** use the same gestures. Previews ease between valid grid
  positions; applying a preview still uses exact block coordinates.
- During Scale, **X**, **Y**, or **Z** isolates one axis; **Shift+X/Y/Z**
  keeps that axis fixed and scales the other two. Show the active axis or
  plane in the viewport. Uniform Scale needs no guide. Extrude shows a guide
  along the face normal or the explicitly selected axis until the gesture ends.
- Add **Duplicate** to the toolbar and the selected shape’s right-click menu.
  Select the copy, offset it by one block where possible, and record the edit
   in geometry history. In Mining Mode, **H** hides the selected shape in Cube
   Select or the whole draft in Face Select. The Explorer eye reflects visibility
   and shows the hidden geometry again.
- Add an **Animate mining hatches** viewport toggle. Save the setting locally
  and keep the hatch stationary when the setting is off.
- In Mining Mode with the viewport focused, **1** switches to **Cube Select**
  and **2** switches to **Face Select**.
- With a shape selected in **Cube Select**, **G** grabs and moves the entire
  shape, including any extruded parts. **S** scales the entire shape around
  its center. Both snap to the block grid; **X**, **Y**, or **Z** constrains
  the transform. Click to apply, **Escape** or right-click to cancel, and
  undo an applied transform as one step.
  Draft geometry can extend to the world bounds. The limits for reviewing
  and submitting mining jobs still apply.
- With the viewport focused, **Shift+A** offers Mining, Pathfinding, and Build
  jobs in Object Mode. In Mining Mode it offers **Add Mining Job** when no
  mining area is selected, or **Add Cube** when editing an area.

## First release: Mine

Open **Mine** from the viewport or choose **Mining** in the lower pane of the
[Device Explorer](device-explorer.md). The panel shows job status and progress
above the details. **Start mining**, **Pause**, or **Resume** stays at the
bottom while the details scroll. The matching viewport button controls the
same selection. **Start mining** opens the review; **Confirm and start** submits
the job.

Use **Assigned turtles** to add, replace, or remove a draft's turtle. Each Mine
job has one turtle, and the assignment locks on submission. **Deposit point**
shows the configured XYZ coordinates and dimension. **Shapes** shows the draft's
cubes and custom shapes eight at a time, with exact bounds for cubes.

- **Add cube:** Show a block-aligned 3D box that can be moved and resized
  independently on each axis before adding it to the draft. A draft can
  contain multiple editable boxes, including disconnected or overlapping ones.
  Each box independently permits **All permitted blocks** or **Selected block
  types**. Adding a box only edits the draft; it neither places a Minecraft
  block nor starts work.
- **Paint:** Use a brush gesture like chunk painting to mark individual,
  visible, mapped blocks returned by the current viewport picker. Unmark
  painted selections with the brush; do not interpolate unknown or hidden
  cells. A painted cell authorizes its picked block type at that coordinate.
  **Keep blocks** switches the brush to marking or unmarking exact excluded
  coordinates. It defaults off (Paint). Turning the mode off does not clear
  exclusions. Kept cells override every inclusion and cannot be dug for access.
- **Block types:** The viewport filter only changes what's displayed and
  pickable. Reuse its searchable type list in the per-cube policy editor.
  **Copy viewport filter** takes a one-time snapshot into the active cube;
  show the result before confirmation. Copying an unfiltered viewport uses
  **All permitted blocks**. An eyedropper adds the sampled **type** to the
  active cube's selected types; it does not paint that coordinate. Allow
  choosing known types absent from view and entering a block ID where
  feasible; the current list is not a complete Minecraft catalogue.
- **Include unmapped blocks** defaults on for cubes. Inside their confirmed
  bounds, inspect unmapped cells live and apply the same cube type and
  protection rules before digging. With the toggle off, capture which
  cube cells have permitted map observations at confirmation; later
  discoveries don't add previously unmapped cells. The toggle never expands
  the painted selection.
- **Allow access tunnels** defaults off. With it off, approach through safe
  air or space cleared by authorized target digs. With it on, the planner may
  propose a corridor under the separate rules below. Disconnected boxes do
  not confer permission to dig across gaps.

Confirm the named turtle separately. Show world and dimension, exact cube
bounds and each type policy, painted and kept coordinates, unmapped policy,
protected-block rules, home, and any separately approved access. Preview
unmapped space as conditional, since its contents are unknown until
inspected. A coordinate is one target when its live block matches any
applicable cube or its painted selection, unless kept or protected; overlap
never counts or digs it twice. Honor all policies on the controller's live
inspection, regardless of what the map showed.

### Access corridors

Find safe routes through existing air, including caves and passages, before
proposing excavation. An access proposal shows the exact corridor, allowed
host block types and access-block budget. Confirm it separately before any
access dig. Prefer one bounded shared corridor for targets that can sensibly
use it. Replanning can use air and the unspent portion of the approved
corridor. Added cells, host types, or a larger budget require new confirmation.
Keep cells and protected blocks still block digging. Pause and report an
unreachable target or exhausted budget rather than digging incidental
off-filter blocks.

## Shared assignment and execution

- **Named miner:** Offer the current selection when eligible, but require
  explicit confirmation of one named turtle. The turtle must be online,
  idle, updated for mining, in the current world and dimension, authorized
  for the operator, and have no unfinished mining job. Only its owner or
  an organization owner/admin for the device can start or resume mining;
  shared movement control alone grants no mining permission. Scope search,
  job views and device requests by existing account, world and dimension
  permissions. Optional tags only filter candidates; no silent reassignment
  or queue-based dispatcher in core.
- **Assign multiple areas:** Select several editable mining areas in the
  Explorer and give each area you want to start a different named turtle.
  **Suggest turtle** checks mapped air approaches and leaves the choice to the
  operator. Review the exact targets and home positions together, then confirm
  the assigned jobs. Unassigned areas stay editable. Batch confirmation does
  not approve access tunnels; use the individual Mine review for that.
- **Live gear:** Reuse the equipped-side, lock and inventory snapshot. Show
  both upgrades, fuel, free inventory and the reason a candidate is blocked
  (including missing or unknown gear, busy, offline, or update required).
  Require a live equipped supported mining tool (initially vanilla diamond
  pickaxe) on one side and a supported chunk loader, equipped and
  equipment-locked, on the other. Verify both on the turtle before start
  and resume. Guard the loader side for the unfinished job against swaps
  and unlocks, including GPS and other equipment commands, and pause if
  live verification fails. Recheck the loader and mining tool before digging.
  A tool in inventory does not qualify. Support only setups verified to
  actually keep chunks loaded; no universal loader item ID or package is
  assumed and this work does not implement a Minecraft chunk loader.
- **Server-run jobs:** Persist confirmed scope, assignment, home, approvals,
  progress and action outcome. Allow one unfinished mining job per turtle.
  Independent jobs in the same world and dimension may run if their dig
  scopes, including access corridors, do not overlap. Coordinate mining
  with exploration, routes, manual control, equipment changes, updates and
  other program leases. Manual takeover pauses mining and waits for the
  outstanding action to settle.
- **Checked actions:** The controller executes at most one checked action in
  flight. Validate the expected pose and inspect adjacent cells before
  moving or digging. Move only through verified safe space. Protect fluids,
  turtles and other devices, containers, and policy-protected blocks;
  exposed fluids or falling blocks that make movement unsafe require
  replanning or a pause. Inspect again after a dig and send the observed
  result through the existing scoped terrain pipeline. A successful dig
  call alone does not establish that a cell is air. Minecraft cannot make the
  inspection and native dig atomic: a concurrent change between those calls
  can defeat the block-type match. Avoid concurrent world edits in the work
  area during a job.
- **Manual service:** Default home to the turtle's starting position, verify
  it and show its coordinates and return plan in confirmation. Reserve
  enough fuel for a checked route home through safe air. Before inventory
  or fuel runs low, return to verified home for manual unload/refuel and
  wait for **Resume**. If return is blocked, pause and show the position and
  obstruction. Never dig for the sake of returning home.
- **Recovery and controls:** Browser closure does not stop work. Turtle
  disconnect, backend restart, pose correction or an uncertain operation
  pauses it. Require authorized explicit **Resume**, fresh checks of pose,
  gear, scope and return route, and reconciliation of uncertain outcomes
  before dependent work. Retry acknowledgements without replaying physical
  actions; re-observe an ambiguous dig and keep its outcome uncertain when
  evidence is inconclusive. **Pause** and local **X** stop dispatch;
  **Cancel** stops dispatch immediately. If a native action is outstanding,
  keep the turtle and confirmed dig scope reserved until the action settles
  with a known outcome or an unknown outcome is reconciled. Only then
  finalize cancellation and release both reservations.
  Show recovered progress on reload: state, current work, mined/skipped or
  unresolved counts, fuel, inventory/home status and blockers. Scope
  changes require fresh confirmation.

## Search and Quarry

### Search: surveyed results and ore veins

From **Chunk select**, choose a footprint, inclusive Y range and ore types.
Search permitted map observations. Optionally request a Geo Scanner scan at
the current pose of an equipped turtle (which may be a separate scout);
reuse scanner support, cost and cooldown checks and preserve return fuel.
An explicit scan never moves the turtle and does not use exploration's
distance check between scans. Search works without a scanner. Show the source
and coverage, distinguishing **no ore observed** from **not surveyed**. Group
adjacent ore blocks into selectable veins. Large veins can span multiple
result fragments. If mapped observations change between pages, reload the
results and choose targets again. Use caves and passages first;
when planning access, show the available air-only and shared-corridor
options with estimates of ore, moves and host-rock digs for each. Where
both exist, compare those estimates before the separate corridor approval.
Review the exact coordinates and types before confirming a named miner.
Revalidate stale results against the live block; further discoveries do not
expand the confirmed dig scope.

### Quarry: bounded top-down sweep

From **Chunk select**, confirm one connected chunk footprint and an inclusive
Y range. Use the actual selected chunks, including negative coordinates and
preserving holes; never fill their bounding rectangle. Show the volume,
bounded mapped entry preview, home and block policy. The runtime verifies
safe entry live and may choose another top-layer approach. Sweep top-down in
a repeatable order.
Inspect unmapped cells in the volume. Default to recognized natural terrain
and ores, with per-job block-type inclusions and exclusions. This is a type
policy: a placed block and naturally generated block of the same type are
indistinguishable, which the confirmation must say. Protected blocks stay
protected. No excavation outside the volume for entrance or exit; pause if
no reachable entry or safe return exists. Report verified clear cells
separately from protected or unresolved cells.

## Optional follow-ups

- **Reversible tool rotation:** At a stationary safe checkpoint, the
  non-loader side can temporarily swap the pickaxe for a Geo Scanner or
  Ender Modem for GPS. Extend the existing reversible GPS helper to
  constrain the swap to that side during mining. Reserve inventory for
  stowed upgrades, separate from loot; verify the pickaxe is restored before
  any dig. Pause on unclear gear or a pose correction. Mine does not depend
  on this feature; the loader lock is mandatory from the first release.
- **Simple shulker packing:** Opt in with one fixed, player-designated empty
  cell adjacent to the parked turtle, never in its approach or exit path.
  An optional permanent marker can sit immediately below the cell. Approve
  the exact cell separately to place the job's shulker there temporarily
  and retrieve it only if verified at that cell. Other containers remain
  protected.
  Use one supplied vanilla box at a time. Reserve a pickup slot and protect
  fuel and equipment slots; transfer only designated loot. Verify placement
  and the receiving inventory before transferring, confirm transfer, and
  verify the box was picked up before leaving. Record the location and
  operation state before placement. If blocked or uncertain, pause, report
  where the box may be and leave recovery to the player without retrying
  blindly or touching another box. Continue manual service at home when
  packing is unavailable. Defer automatic placement-cell choice, exact-cell
  marker swaps and a shared single-file dock with head-only packing and
  forward or side exit. Basic packing does not depend on a dock queue.

## Integration and release checks

Implement from a baseline that includes the existing **Filter blocks**,
viewport chunk-selection, and turtle-control work. Use these integration
points:

| Area | Repository anchor |
| --- | --- |
| Viewport and picking | `components/Map.tsx`, `components/ViewportIconMenu.tsx`, `components/BlockHover.tsx` and `lib/blockPicking.ts` under `frontend/src/renderer/src/`; reuse visible picking for Paint/eyedropper. Use `components/ChunkSelection.tsx` for brush interaction patterns and `components/ChunkContextMenu.tsx` for Search/Quarry. |
| Panel and gear | `DeviceExplorer.tsx`, `DevicePanelSplit.tsx`, `BlockTypeFilter.tsx` and `TurtleInventory.tsx` under `frontend/src/renderer/src/components/`; reuse live gear/lock telemetry from `computers/main/controller/websocket.lua`. Extend `controller/equipment.lua` and its `with_ender_modem` caller in `controller/turtle.lua` for the loader-side guard and optional rotation. |
| Jobs, routing and terrain | Follow the sequencing and durability of [server-led exploration](exploration.md) in `backend/app/services/server_exploration.py` and `computers/main/controller/server_exploration.lua`; reuse known-air routing in `backend/app/services/exploration_planner.py` and scoped observations in `backend/app/services/block_service.py`. Integrate the control handoff with `computers/main/startup.lua`; advertise a separate mining controller capability. Reuse `computers/main/controller/geoscanner.lua` for optional scanning. |

1. **Mine:** Exercise moving/resizing boxes, disconnected and overlapping
   scopes, mixed cube policies, painting/unmarking visible blocks only, and
   Keep overriding every inclusion and blocking access. Verify the filter
   snapshot and eyedropper, unmapped on/off, no action before confirmation,
   and denial of incidental digs with tunnels off. Check named assignment,
   mining authorization, stale gear and loader guarding (including GPS),
   exclusive control, overlapping-job rejection, post-dig observation and
   manual service. Cancel mid-dig and verify jobs using the same turtle or
   an overlapping dig scope are rejected until the action settles. If the
   outcome is unknown, verify both reservations persist until reconciliation
   and are released afterward.
2. **Search:** Verify map-only use, scan coverage and empty vs unsurveyed,
   vein selection, stale discoveries, safe-air preference, and no scope
   expansion after another scan. Verify a repeat on-demand scan at the same
   pose after cooldown and the preview estimates when one or both access
   options exist. Exercise separately approved shared corridors, wrong host
   type, blocked or kept cells, and budget exhaustion. Apply the same
   corridor checks to Mine before releasing its tunnel option.
3. **Quarry:** Exercise negative chunk coordinates, holes, disconnected
   footprint rejection, inclusive Y, top-down order, type overrides,
   protected cells, liquids and falling blocks. Verify blocked entry and
   return handling and no out-of-volume dig.
4. **Optional logistics/rotation:** Verify full and partial boxes, reserved
   slots, blocked or interrupted placement/transfer/pickup and cancellation
   or restart with a box still placed. Verify a different or unverified
   box in the confirmed cell is left alone for player recovery. Exercise
   failed tool restore, inventory pressure and GPS pose correction without
   ever touching the loader side.
5. **In-game release verification:** Before releasing Mine, verify genuine
   chunk loading on the supported Minecraft/CC:Tweaked setup with players
   away from the work area. Run Mine with a real turtle, close the browser
   mid-job, and verify local X, disconnect, restart and explicit resume
   without repeating a dig. Recheck checked movement, return and terrain
   visibility for Search and Quarry on release. Before enabling optional
   packing, verify intact pickup and transfer without drops: `turtle.drop`
   can eject items if the receiving inventory is absent.

**Proposed limits, open to calibration:** Start with 256 explicit painted or
confirmed ore targets per job, a separate 16,384-cell ceiling for the union
of Mine cuboids, 128 access blocks per job, and 65,536 Quarry cells (four
chunks across 64 layers). Count volume cells before filtering by type so
planner work remains bounded even when few blocks match. Paginate Search
results and bound planning work. Final limits and the supported chunk-loader
setup depend on in-game verification.
