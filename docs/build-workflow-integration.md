# Build Mode

Select an enrolled turtle and choose **Build** from the viewport’s mode dropdown
or radial menu.
Pick a material from that turtle's inventory. Click a terrain or hologram face
to add a planned block next to it. Shift-click a hologram to erase it, or use
the exact **X, Y, Z** fields in the green Build panel.

**Confirm Build** submits the plan to the selected turtle. The Explorer shows
progress and the **Pause**, **Resume**, and **Cancel** controls. If the turtle
needs supplies, refill it and choose **Resume**; already placed blocks remain
complete. An updated turtle controller is required.

## Coordination with other tools

`app.services.build_runtime.unfinished_build(session, computer_id)` returns any
unfinished Build, including paused, cancelling, and supply-paused jobs.

Build creation and Resume use `lock_mining(session, org_id)`, refresh scope and
management authority, reject unfinished Mine/running exploration, and check live
readiness plus `computer_manager.mining_executor_idle` (manual, pending manual,
pending program, scan, non-idle program). Each running tick rechecks authority,
scope, Mine/exploration ownership and executor readiness.

Mine assignment and resumption and autonomous exploration respect the same
turtle reservation. New Build and Mine jobs also check each other's target,
access, and home reservations.

- `ComputerConnectionManager.require_unreserved` rejects unfinished Build before
  equipment/program changes.
- Browser manual begin calls `pause_build_for_manual` after the Mine guard:
  pause is durable, and an outstanding checked action must settle before control.
- Computer pose/type edits and device deletion reject unfinished Build under the
  same lock. Deletion removes terminal Build actions/jobs before their device FK.
- Lua startup uses one shared busy worker. Build blocks Mine execution, exploration,
  scans/equipment/update starts and enrollment while reserved; manual movement is
  allowed only after Build is inactive/settled. Local X/Q stops both executors.

## Safety / current bounds

Plans contain at most 256 unique exact positions. Only a conservative shared
allowlist of inert single-cell vanilla materials is supported. Falling blocks,
buckets, seeds, multi-block items and arbitrary mod items are intentionally not
accepted: native `turtle.place` may otherwise affect unconfirmed positions.
Unsupported inventory items remain visible but disabled.

Navigation is bounded air-only planning over scoped map hints/live inspections.
Every native move re-inspects its destination. Every placement selects an exact
live matching slot, checks air (including liquids/waterlogging), connection,
run, expiry and pose; it never digs/replaces. Native placement is not atomic
with inspection; concurrent in-game edits remain a Minecraft limitation.
Placements that seal the known route home are refused. Completion does not
automatically return home; it reports the final live turtle position.

Missing/blocked materials are deferred while other feasible supplied cells are
built. Refill and Resume rechecks unresolved cells, preserving terminal progress.
Unreachable/occupied cells pause with a reason, never widen digging authority.

Actions use durable prepare/arm/start/result receipts. An armed instruction is
never retransmitted. Duplicate results are acknowledged without reapplying
progress. Restart/disconnect pauses and fences outstanding work. A truly unknown
placement is never replayed; Cancel can abandon it only after a durable turtle
quiescence fence, preserving evidence that its outcome may be unknown.
HTTP confirmation retries retain one request identity.

## Local checks

Use the existing backend venv with the worktree backend cwd:

```sh
$HOME/.cache/cc-viewport-probes/backend-venv/bin/python -m pytest tests/api/test_building.py tests/api/test_mining.py -q
```

Also run related manual/program/equipment/controller-update/installer/exploration
API tests, `npm run typecheck` in `frontend`, targeted ESLint, and (repository cwd):

```sh
lua tests/lua/building_test.lua
lua tests/lua/startup_building_test.lua
lua tests/lua/mining_test.lua
lua tests/lua/startup_manual_test.lua
lua tests/lua/startup_exploration_test.lua
node --experimental-strip-types --test tests/frontend/build-plan.test.mjs tests/frontend/build-panel.test.mjs tests/frontend/block-picking.test.mjs
```

The viewport browser smoke exercises hologram placement and job submission on
a mock controller. These local browser, API, and Lua checks do not verify
placement in a live Minecraft world.
