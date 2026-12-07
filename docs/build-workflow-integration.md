# Build workflow integration

## Interfaces / small shared-file seams

- `useBuildWorkflow(context, scope, selectedTurtle)` owns turtle-specific drafts,
  scoped polling, idempotent confirmation IDs, and job controls. `context` must
  include controller/account/world/dimension; changing it aborts pending requests.
- `BuildViewport` is a separate R3F child. Pass `enabled` only in Build mode,
  outside manual control, live/online, and while no confirmation is pending.
  Pass a material only if it is currently in this turtle's inventory and in the
  supported material list. Holograms have `buildBlock` metadata, **not**
  `viewportKind: blocks`; nothing is inserted into terrain/map observations.
- `BuildPanel` is the green toolbar/editor. It supplies exact coordinates,
  replacement of a *planned* material, per-cell erase, and confirmation.
- `BuildJobsExplorer` is mounted through the optional `DeviceExplorer.buildJobs`
  slot. It displays all submitted scoped jobs, progress, reasons, and controls.
- Map currently has a small standalone `buildMode` button for independently
  runnable verification. When merging the mode worker, remove that button/state
  and derive `buildingActive` from `interactionMode === 'build'`. Disable
  `objectCursor`, fly, mining gestures, and route editing while building. Keep
  `BuildViewport`, `BuildPanel`, and the Explorer slot. No shared CSS was changed.
- Shared backend wiring: API router, database table registration/restart recovery,
  registration schema, websocket dispatch, connection manager. `program_info`
  advertises boolean `build_control`; old controllers show “Update required”.
- Shared Lua wiring: startup worker and websocket handlers. The existing
  `controller/mining.lua` journal accepts `options.build` with **separate** Build
  disk paths; `controller/building.lua` supplies the inert-block allowlist.
  Mine behavior remains unchanged. Both startup test network mocks acquire one
  `set_building_handlers` stub. Build journal files are protected from editing.

## Exclusive-access integration for the lead

`app.services.build_runtime.unfinished_build(session, computer_id)` returns any
unfinished Build, including paused, cancelling, and supply-paused jobs.

Build creation and Resume use `lock_mining(session, org_id)`, refresh scope and
management authority, reject unfinished Mine/running exploration, and check live
readiness plus `computer_manager.mining_executor_idle` (manual, pending manual,
pending program, scan, non-idle program). Each running tick rechecks authority,
scope, Mine/exploration ownership and executor readiness.

The lead should add reciprocal `unfinished_build` checks under the same lock in
Mine assignment/Resume and exploration start/planning. Mine creation should also
honor other Build target/home reservations, as Build already honors unfinished
Mine targets/access/home and other Build targets/home at confirmation.

Already wired here:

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

These are local mocked API/socket/CC checks, not CI or live Minecraft evidence.
At the worker handoff, the combined focused backend run passed 112 tests and the
frontend run passed 13 tests. Full frontend TypeScript checks, error-level
targeted ESLint and six relevant Lua scripts passed. Browser/GPU interaction,
PostgreSQL runtime and live Minecraft remain unverified; formatting-only ESLint
warnings remain in the new TS modules.
