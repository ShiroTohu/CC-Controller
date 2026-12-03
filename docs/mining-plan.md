# Turtle mining plan

Status: **Planned — not implemented.**

Add three viewport workflows to CC-Controller: **Mine** selected blocks,
**Search** for ore and mine confirmed results, and **Quarry** a bounded volume.
They share a server-run job system. Each job uses one turtle, survives browser
closure, and preserves progress for explicit recovery. Players unload and
refuel at home; optional shulker packing extends the time between trips.

## Viewport tools

| Tool | Workflow | Dig permission |
| --- | --- | --- |
| **Mine** | Use the Mine toolbar button to mark individual mapped blocks, review the selection, assign a turtle, and confirm. | Only the selected coordinates, when the live block matches the selected type. Approach through air. |
| **Search** | Use the Chunk select menu, enter an inclusive Y range, and choose ore types. Review results from permitted map observations or request an on-demand Geo Scanner scan from the turtle's current position. Select results before starting a job. | Confirmed ore targets by default. An optional, separately confirmed tunnel can break permitted host rock inside a previewed corridor, up to a stated access-block budget. |
| **Quarry** | Use the Chunk select menu and enter an inclusive Y range. Review the volume, entry, home, and block policy before assigning a turtle and confirming. | Permitted blocks in the selected chunks and Y range, including unmapped cells. Default to recognized natural terrain and ores, with per-job block-type additions and exclusions. Protected block rules still apply. |

Search identifies the result source and distinguishes **no ore observed** from
**area not surveyed**. The optional scan stays at the current pose, respects
scanner cooldown and the fuel reserve, and cannot start digging. Tunnel
replanning may use air or the approved corridor. Expanding the corridor or
changing the access-block budget requires a new confirmation.

Quarry clears the volume top-down in a repeatable sweep. Use the selected chunk
footprint, preserving holes, rather than filling its bounding rectangle. The
first release takes one connected footprint per job and requires a reachable
entry. Travel to the entry never excavates outside the volume. Natural terrain
is a block-type policy: the turtle cannot distinguish naturally generated stone
from stone a player placed. State this in the confirmation.

## Turtle assignment

The **Assign turtle** picker lists turtles the operator can use in the current
world and dimension. Reuse live equipment telemetry for both upgrade sides.
For digging, an eligible turtle is online, idle, running a compatible
controller, has no unfinished mining job, and has a supported tool **equipped**.
Start with the vanilla diamond pickaxe; support modded tools explicitly.
A pickaxe in inventory does not qualify until the player equips it.

Show the turtle's name, equipped tool, fuel, and approximate distance to the
work area. For unavailable turtles, show why: **No mining tool equipped**,
**Equipment unknown**, **Busy**, **Offline**, or **Update required**. Preselect
the currently selected turtle when eligible, and name it in the confirmation.
Recheck the equipped tool on the turtle before start, resume, and each dig.
If it is missing, pause with a clear reason. Search can use a scanner-equipped
turtle for discovery and a different, pickaxe-equipped turtle for the mining
job. A confirmed job stays assigned to one turtle.

### Proposed: tags for assignment

Let a turtle have multiple user-defined tags, such as `quarry`, `scout`, or
`west-base`, independently of its [Device Explorer folder](device-explorer.md).
Use tags as optional filters in **Assign turtle**. For example, filtering by
`west-base` narrows the list to that crew; live equipment, availability, world,
and permission checks still determine which turtles can do the job. A turtle
tagged `quarry` that loses its pickaxe stays tagged but becomes unavailable for
digging.

Add the filter after the basic picker works. If a tag has no eligible matches,
show that explicitly and let the operator clear the filter or fix the blocker.
The operator still confirms a specific turtle. Tag changes do not affect
running jobs or grant control. Automatically choosing a turtle from a tagged
group is a follow-up that would use the same eligibility checks.

### Other assignment options

| Option | When it helps |
| --- | --- |
| **Pick a named turtle** | The operator knows which turtle to use. Reuse the current selection when eligible. This is the baseline. |
| **Recommend a ready turtle** | Several turtles qualify. Suggest one using the route to the work area, return fuel, and free inventory. The operator still confirms the named turtle. |
| **Filter by Device Explorer folder** | The operator already groups turtles in private folders. A folder is a convenient picker filter when multiple overlapping tags are unnecessary. |
| **Prefer a home station** | Turtles operate from different service points. Prefer one based on its confirmed home and route rather than its straight-line distance to the job. |
| **Dispatch from a job queue** | Operators want to submit work before a turtle is available. A future dispatcher could assign each job to one eligible turtle when it becomes available, with an explicit waiting state and a fresh eligibility check at dispatch. |

Start with the named picker. A recommendation can reduce clicks without
changing who confirms the job. Queue-based dispatch and automatic assignment
are separate follow-ups.

## Fuel, loot, and shulker packing

- **Home:** Default to the turtle's starting position and show the home
  coordinates before confirmation. Reserve fuel for a checked route home
  through air. When fuel or inventory space is low, return for manual service
  and wait for **Resume**. If the return route is blocked, pause and show the
  turtle's position and the obstruction.
- **Shulker setup:** Packing is opt-in per job. The player supplies empty vanilla
  shulker boxes in designated slots and confirms a reachable staging cell.
  Show the staging cell separately in the preview; it grants permission to
  temporarily place and retrieve the turtle's own box there.
- **Pack and retrieve:** When inventory space runs low, travel to staging through
  air. Place one box, verify that the intended inventory is present before
  transferring, move only the contents of designated loot slots, and retrieve
  the box. Keep fuel and equipment slots out of packing, reserve pickup space,
  and verify that the box is back onboard before moving. Return home when no
  usable boxes remain.
- **Recover interrupted packing:** Record the staging coordinates and operation
  state before placement. If a disconnect, missing box, or ambiguous pickup
  interrupts the operation, pause and show where the box may be. Reconcile the
  box and inventory before resuming. Verify transfer and intact pickup in
  Minecraft before enabling packing on a supported setup: CC:Tweaked's `drop`
  can eject items into the world when the receiving inventory is absent.

## Job execution and recovery

The server owns the confirmed scope, work plan, and durable progress. The Lua
controller executes one checked action at a time. Reuse the sequencing and
persistence patterns from [server-led exploration](exploration.md), the
non-digging path planner, and the scoped observation pipeline. Advertise mining
as a separate controller capability and show **Update required** on older
controllers.

- **Confirmation and access:** Show the turtle, world and dimension, exact dig
  scope, block rules, home, and any tunnel or shulker permissions. Require a
  fresh confirmation for a scope change. The turtle owner or an organisation
  owner/admin can start or resume digging. Shared movement control alone
  does not grant mining. Search, job views, and device requests use the
  appropriate account, world, dimension, and device scope.
- **Exclusive control:** Allow one unfinished mining job per turtle. Independent
  jobs may run concurrently in non-overlapping dig areas in the same world and
  dimension. Exploration, routes, manual control, equipment changes, and
  updates share the turtle's execution lock. Manual takeover first pauses mining
  and waits for an outstanding action to settle.
- **Live checks:** Check pose and inspect the adjacent target immediately before
  movement or digging. Report changed targets, protected blocks, fluids,
  failed digs, and pose errors. Inspect again after digging and publish the
  observed result through the existing terrain stream. A successful dig call
  alone does not make a cell air.
- **Recovery:** Browser closure does not pause the job. Turtle disconnect, server
  restart, and pose correction require explicit resume. Acknowledgements may
  be retried without repeating physical actions. After an ambiguous dig,
  reconcile with fresh observations and keep its outcome uncertain unless
  confirmed. **Pause** preserves progress, local **X** pauses the turtle, and
  **Cancel** ends the job. An action already in progress may finish.
- **Progress:** Show the status, current work, mined and skipped counts, fuel,
  shulker status, and current blocker in the device panel. Reload the view
  from persisted state when the app reconnects. Quarry distinguishes confirmed
  clear cells from protected or unresolved cells.

## Delivery and acceptance

1. **Shared jobs and Mine:** Deliver persistence, permissions, controller
   handoff, the assignment picker, checked digging, terrain updates, progress,
   and recovery. Verify that only picked blocks are dug, that control cannot
   overlap, and that missing or changed equipment blocks digging even when
   the picker last showed the turtle as ready. For tag filtering, verify that
   a tag match cannot bypass eligibility or retarget an existing job.
2. **Search and tunnels:** Add scoped ore search, scan coverage, target review,
   and separate corridor confirmation. Verify stale results, scanner-less
   operation, blocked corridors, and exhaustion of the access-block budget.
3. **Quarry:** Add the volume preview, block settings, sweep, overlap checks, and
   return trips. Verify negative chunk coordinates, holes, inclusive Y bounds,
   protected blocks, liquids, falling blocks, and blocked entries or exits.
4. **Shulker packing and live verification:** Verify full and partially filled
   boxes, reserved pickup space, blocked placement, interrupted transfers, and
   restart or cancellation with a box still placed. Exercise all three workflows
   on a CC:Tweaked server, including closing the browser mid-job and resuming
   after a disconnect without repeating a dig.

Proposed launch limits are **256** selected Mine or Search targets, **128** access
blocks for a Search tunnel, and **65,536** Quarry cells (four chunks across
64 layers). Paginate Search results and bound planner work. Validate these
starting limits against in-game throughput.

Start the implementation branch from a baseline that includes the viewport
chunk selection and turtle-control work. Cooperative fleet jobs, autonomous
scanner expeditions, automatic depot unloading or refueling, and chunk loading
are outside the first release.
