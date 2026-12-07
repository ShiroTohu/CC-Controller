# Mining viewport implementation

Base: `1df2784a41b7a9c057203d8c45a72430a5505bc2`. The
[Mining viewport follow-up](mining-plan.md#mining-viewport-follow-up) is the
product brief. This plan specifies implementation defaults where that brief
left choices open. Creation and geometry editing remain client-side drafts;
review and server confirmation are separate actions. Existing running jobs
keep their persisted plans, progress, and controls.

## 1. Drafts and viewport controls

- **Mine** on the viewport toolbar creates a draft with one 3×3×3 cube at the
  camera target, selects it, and enters Edit Mode. **Mining** in the device
  panel opens the pane without creating a draft. Place a clock-height
  **Object Mode / Edit Mode** dropdown above the viewport's vertical rail.
  Put the **Vertex / Edge / Face** dropdown beside it in Edit Mode, and
  highlight the face under the pointer and the selected face.
  Scope Tab to the focusable Mine canvas area: only intercept it when that
  area owns focus and the viewport is active. Leave form fields, dropdowns,
  code editor, other tools, and manual-camera controls to their usual key
  handling. Provide a visible focus indicator and a normal keyboard path
  out of the viewport (e.g. Shift+Tab).
- In Object Mode, show a list of named editable drafts and **New mining job**.
  Creating one gives it a stable ID and an editable default name, makes it
  active, and enters Edit with zero targets. On entry to Edit, select the
  sole visible editable draft automatically. Implementation defaults:
  exactly two and more than two use the same rule (restore the last selected
  visible editable draft); if none is eligible, leave Edit idle until the
  operator selects one. With zero drafts, leave Edit idle as well. Preserve
  the last selection on return to Object. Confirmed jobs never enter this
  selection logic.
- Keep drafts and remembered selection in browser storage scoped to the
  controller, signed-in account, world, and dimension. Use a versioned
  payload, validate restored data, and read the new scope before writing on a
  scope change. Persist committed geometry, names, policies, Paint, Keep,
  and the unmapped choice; keep tools and previews transient. Drop transient
  state and stale request results on draft/scope switch, logout, or leaving
  the viewport. Failed confirmation keeps the draft. A successful save
  can retire only the exact submitted draft ID and revision in its original
  scope; leave newer edits and other drafts intact. Display the saved server
  job separately.
- In Mine Edit only, show the contextual red **Add cube / Scale / Loop Cut**
  group. Reuse existing cube move, per-axis resize, and delete behavior; Scale
  opens the active box's anchored grid resize, with axis-aligned bounds fields
  as a precise input. Custom shapes use element editing, rather than a scale
  that could create fractional vertices. Keep Paint / Keep exact cell picks
  and make the eyedropper icon-only with tooltip and accessible name. Its
  sample edits the active shape's block-type filter; it does not paint a cell.
- Place **Shape / Blocks** beside the viewport appearance control while
  editing. Shape draws continuous red edges (no triangulation seams),
  translucent red fill, and a single family of diagonal hatch lines in the
  outline color. Use low enough opacity to keep terrain legible. Blocks uses
  the canonical selected-cell runs, drawing a stepped cell boundary plus
  existing Paint/Keep markers. The toggle changes only overlay display, with
  Shape as the initial default; neither camera nor payload changes. Blocks
  shows geometric eligibility, with exclusions marked separately; server
  type and mapped-observation policy still decide what a Mine may dig.

## 2. Shared client geometry

Keep policy and geometry independent. A draft holds ordered shapes with stable
IDs, each a cuboid with inclusive cell `lower`/`upper` or a mesh with indexed
grid vertices, ordered face boundaries, and persisted wire edges, plus the
existing `block_types` policy. Retain `painted`, `keep`, and `include_unmapped`
at draft level.
Store geometry, not a second cached cell selection. A pure shared module
(`lib/miningGeometry.ts`, with `lib/mineSelection.ts` retaining policy/brush
behavior) owns box conversion, mesh edits, exact voxelization, and canonical
runs. An intentionally incomplete edit can commit to the draft and persist
across reload (e.g. a wire or unfinished shell). Only a valid current
revision publishes exact runs. For incomplete, invalid, or pending
geometry, expose its status, clear any old Blocks mask, and disable all
confirm actions and new Search/scan or Quarry entry requests. Use validated
results in Blocks and payloads. Preview operations work on a disposable copy.
While a cube, cut, or extrusion preview is open, block all review,
confirmation, Search/scan, and Quarry entry requests even if the preceding
committed revision has valid runs. This prevents submitting the old shape
while the viewport shows an uncommitted candidate.

Client handoff: expose `MiningRun` in the wire shape below; use a discriminated
box/mesh geometry type and a validated result containing runs by shape ID and
merged union runs. Derive exact Search/Quarry runs by subtracting Keep from
that union; use those runs for their Blocks preview and payloads. Keep
selection IDs and candidate geometry separate from the validated result.
Mount the viewport editor against the active draft ID; panel and network code
consume the committed result, never Three objects or hit tests. Pass explicit
open-preview and incomplete/invalid/pending states to all review actions.

**Coordinate convention.** In grid coordinates, cell `(x,y,z)` occupies
`[x,x+1] × [y,y+1] × [z,z+1]`, and its center is
`(x+.5,y+.5,z+.5)`. A cuboid's geometric bounds are `[lower, upper+1]`.
The Three viewport places block centers at integer coordinates; translate
grid points by `(-.5,-.5,-.5)` for rendering and picking, and reverse the
translation when editing. Never apply that offset to API cell coordinates.
Use translated local coordinates for geometry predicates and buffer vertices
to avoid losing precision near world borders.

**Loop Cut.** `Ctrl+Shift+R` or the contextual button enters the tool and shows a
crosshair. Test visible active cuboid edges against the pointer in screen
space (start with 8 CSS pixels; choose nearest, break ties by depth then stable
edge order). Preview without mutation. An edge along Y cuts perpendicular to
Y (horizontal); X/Z edges cut perpendicular to their own axis (vertical).
Thickness `L` permits at most `L−1` cuts, also capped by remaining draft shape
slots. Default to one cut; while a candidate exists, wheel up/down changes the
count within `1…max` and consumes the wheel before camera zoom, including at
its limits. With `k` cuts place boundaries at
`lower + floor(i * L / (k+1))` for `i=1…k`; a cut at `p` ends the lower slab
at `p−1` and starts the next at `p`. Left click replaces the source with
independent cuboids in order, inheriting the exact policy; Escape or right
click cancels and restores the cursor without a camera/context-menu action.
A one-block axis, exhausted shape limit, or custom mesh has no valid
candidate and can explain why. Restrict cutting to the cuboid representation;
arbitrary planes through meshes could introduce fractional vertices or change
the center-on-boundary union.

**Element editing.** Offer Vertex, Edge, Face select. Convert a box to a mesh
only on the first committed element edit. Vertex Shift+click toggles selection
and records selection order; edge and face edits use one element. `E` starts a
preview; derive signed drag from the chosen axis projected through the selected
element (choose the strongest screen projection if a default direction is
degenerate). Default to face normal for face extrusion, dominant displacement
for edge/vertex edits; `X`/`Y`/`Z` replaces the direction with that world axis.
Snap the displacement to integer grid components, reject zero displacement
as a commit, and use the same commit/cancel gestures as Loop Cut:

- Face: move a copy of the whole boundary by one common displacement, replace
  the original face with the cap, and connect corresponding boundary edges
  with side faces. Preserve the full footprint, including concave faces.
- Edge: move its two shared endpoints together. Update the attached faces and
  any other incident faces through the same endpoint IDs, so the shell
  stretches without creating cracks or detached faces. Preserve the existing
  triangulation on faces bent by an edge move; triangles provide their
  explicit surface. Reject degeneracies or intersections.
- Single vertex default: add one snapped endpoint and an open wire segment
  from the selected vertex. The wire by itself adds no volume; show it as
  incomplete. `F` with at least three vertices fills one simple planar
  boundary in selection order (click order for a concave boundary). Consume
  wire segments used by the face. Allow removing a loose wire tip from the
  draft so an incomplete edit is recoverable. Reject a duplicate face,
  repeated point, nonplanar fill, or crossing boundary. No multi-vertex E or
  arbitrary face inference.
- Provide an **Undo last geometry edit** action for the active draft so a
  committed F, extrusion, or split can be undone without rebuilding the
  shape. Persist and validate that single bounded snapshot with the draft so
  an unfinished face can be undone even after reload. Do not roll back
  unrelated name, policy, Paint, or Keep changes.

**Validation and voxelization.** A confirmable custom shape is one consistently
oriented, closed, connected, non-self-intersecting shell with nonzero volume.
Reject loose wires, duplicate vertices at the same location, degenerate faces,
non-manifold edges or vertex fans, and triangle pairs that intersect outside
their shared topological vertex/edge (including coplanar overlap). Choose
explicit indexed triangle topology per face when triangulating the mesh,
persist it with the face, and preserve those diagonals once selected for
editing or deformed. Triangulate simple planar faces deterministically,
including concave faces. The viewport fill and voxelization use the same
indexed triangles; the red outline uses face boundaries without triangle
seams. Check boundary membership first,
then use a parity test with deterministic edge/vertex handling (or a
winding/solid-angle test on the checked shell). Include centers on faces,
edges, or vertices, once. Numerics must distinguish an on-surface center
from a nearby outside center, including negative coordinates and translations.
Keep a direct box-to-runs path; do not triangulate or center-test boxes.

Start with at most 32 shapes, 128 vertices and 256 triangulated faces per
custom shape. Check candidate AABB dimensions before scanning; cap a custom
shape at 65,536 candidate centers and a draft rebuild at 4,194,304
candidate-center × triangle tests, with a separate triangle-pair check bounded
by the triangle limit. Stop early with a clear size/complexity error. Coalesce
mouse-move events; do cheap shape previews during drag and compute exact runs
only on committed geometry. Bound work before allocating overlay buffers;
never submit a stale mask while the current revision is invalid or pending.

## 3. Server contract

Use a common exact run `{y, z, min_x, max_x}` with inclusive endpoints,
sorted numerically by `(y,z,min_x)`. Within one row no runs may overlap,
touch, or repeat; the client merges those intervals. World bounds are
`MinePoint` bounds (X/Z `−30,000,000…30,000,000`, Y `−64…319`).
Reject extra fields, non-integers/booleans, reversed endpoints, empty region
variants, unsorted/noncanonical runs, and over-limit widths/counts/sums
before expansion or issuing queries. Cap wire runs at 16,384 aggregate per
selection/plan, and retain the existing 256 explicit Paint/Keep limits.
The run region exposes exact volume, interval membership by `(y,z)`, and
bounded interval intersection. No mesh runs through backend triangulation.

Backend callers use `SearchSelection.contains((x, y, z))` and `.volume`
for either variant. With exact geometry, `.run_region` provides
`clipped_runs(lower, upper)` for an inclusive cell box, `minimum_radius(center)`
for the nearest selected cell in Chebyshev distance, `intersects(other)` for
region overlap, and `intervals()` for ordered `(y, z, min_x, max_x)` spans.
Canonical order is preserved by clipping.
The region indexes interval starts for lookup without storing individual cells.

| Existing endpoint / model | Additive exact-shape form |
| --- | --- |
| `POST /mining/jobs`, `POST /mining/access-preview` (`MineSelection`) | Keep legacy `cuboids`. Optionally add `run_shapes: [{runs, block_types}]` for custom shapes. Combined maximum 32 box/run shapes and 16,384 unique shape cells, with at most 16,384 per shape. Validate total union by merging intervals before cell expansion; never union shape policies into one filter. Keep old box-only bodies valid. |
| `POST /mining/search` (`SearchSelection`), `POST /mining/search/scan` (`selection`; full API path `/api/v1/mining/search/scan`) | Supply `runs` in place of `chunks/min_y/max_y`; keep `ore_types` and the existing wrappers. Exactly one geometry variant. Cap at 65,536 union cells and the common run limit. |
| `POST /mining/quarry/entry`, `POST /mining/quarry/jobs` (`plan`) | Same `runs` alternative and caps inside `plan`; retain `block_policy`, `computer_id`, and `expected_home` in their existing locations. |

For Search and Quarry, merge the same committed shapes into one exact union
and subtract all Keep coordinates before generating canonical runs and
checking final payload limits. Keep exclusions also override Mine shapes and
Paint. Mine-only per-shape filters, Paint, and unmapped selection do not
modify the Search/Quarry union. Quarry continues to use its own explicit
type include/exclude policy. An empty post-Keep union cannot be submitted.
Expose Search and Quarry beside Mine in the Mining panel for the selected
draft. Preserve Search's explicit transfer of chosen ore coordinates into
that draft's Mine Paint targets, with current observation validation and
limits. A transfer does not confirm a job or approve an access route.
Use the same immutable result for a Quarry preview and confirmation, or for
Search pagination and scan. Invalidate results when region, relevant policy,
assignment/home, or scope changes; an earlier active request cannot install
results on the new revision. In `useMiningJobs`, capture the active
confirmation operation, auth/scope, submitted draft ID/revision, and current
session's CSRF token at the job POST. Bind that token to both the create
request and the separate automatic Resume; the server checks it against the
session cookie even if another tab replaces the cookie between local
validation and sending Resume. Suppress automatic Resume on a scope switch,
logout, changed cookie token, replaced operation, or changed draft. Ignore
stale UI results and retire only the matching submitted draft version. The
server may already have saved the job paused; surface it through the correct
scope's job list for deliberate Resume.
Keep old chunk payloads and persisted Quarry plans readable with the same
cursor order. Keep job data in existing JSON;
no backfill or change to the action protocol for Mine/Quarry.

**Mine.** Replace cuboid-only membership checks with policy-bearing shape
membership. For mapped-only Mine, freeze exactly the current latest scoped
observations, and require the *same* matching shape policy to admit both
the frozen type and live type. Keep wins over shapes and Paint; stale Paint
still rejects at confirmation. Preserve unmapped conditional targets, exact
approved access corridors, and existing live type/pose/fuel/protection/home
checks. No route may add off-plan digs. Use existing box predicates and
bounded batches for sparse runs (e.g. 96 run predicates per query, with exact
Y/Z and X range); select newest scoped row per cell before testing type.
Reuse exact membership for reservation checks. Avoid a giant bounding-box
query, unbounded SQL expression/parameter lists, and large eager expansion
of unvalidated input.

**Search.** All map, candidate-page, and vein inputs use exact membership.
Pass exact runs as one bound JSON rowset so each survey or candidate page
reads one database statement snapshot, with global sort/page order. Keep
same-type six-neighbor grouping, 256-coordinate results, scoped
latest observations, and source/coverage semantics (absent blocks are
unobserved). Include canonical geometry and existing visibility inputs in
the revision token. Stationary scans compute the minimum Chebyshev radius
against exact intervals, and fence only selected sections in range. For an
exact command, encode only selected cells within radius 16 of the expected
scout pose into a fixed-size hex bitmask; never send exact runs on the scout
WebSocket. The mask contains 35,937 bits in 4,493 bytes (8,986 hex characters).
With `(dx,dy,dz)` relative to the expected pose, use the zero-based index
`((dy+16)*33+(dz+16))*33+(dx+16)` (X fastest), low bit first within each byte;
zero the unused high bits in the last byte. Send selected ore types and keep
the existing radius, fuel, pose, expiry, request lifetime, ore priority, and
64-row result guards. Match returned rows against the original exact selection,
pose/range and section fences before storing them. Keep the legacy
`stationary_scan: 1` registration and add an
optional `stationary_scan_runs: 1` capability for exact commands; older scouts
continue serving legacy scans, and exact scans on them return a controller
update message. Keep map Search available independently.

**Quarry.** For exact plans, index compact runs with layer and prefix counts
for cursor lookup. Iterate Y descending, then Z ascending, then X ascending
within a layer. Entry candidates and nearest-entry fallback use actual
highest-Y cells. Preserve choice of a reachable start by rotating only the
first layer by its persisted `start_offset`; each following layer has its own
width and starts in canonical order. Preserve legacy rotation per layer
for saved chunk plans. Exact plans can be disconnected; an unreachable
next cell follows the existing pause/recovery path and must not authorize
digging through gaps. Use exact intersection for reservations across
legacy/new Quarry, Mine, and separately approved corridors. Keep verified
return, home, policy, uncertain-action recovery, and no-dig-outside-plan
checks in the existing runtime.

## 4. Milestones and file ownership

Use the current feature branch as the integration branch and start separate
worker branches/worktrees from it, with
explicit-path signed commits and no push. Freeze the geometry and wire
contracts above before parallel implementation. File names in the frontend
rows are relative to `frontend/src/renderer/src/` unless rooted at `tests/`.
Builders own their tests as listed; only integration owns the shared smoke
scripts and final wiring.

| Milestone | Ownership and handoff |
| --- | --- |
| **A — Geometry and scoped draft state** | `lib/miningGeometry.ts`, `lib/mineSelection.ts`, `hooks/useMiningDraft.ts`, `tests/frontend/mining-geometry.test.mjs`, `tests/frontend/mine-selection.test.mjs`. Export pure edit/validation/run functions; expose scoped draft CRUD, selected ID and remembered selection, staged preview actions, and stable selection inputs to UI. No network or Three dependency in geometry. |
| **B — Viewport tools and overlays** | `components/{MiningViewport,ViewportToolbar,ViewportMenus,ViewportIconMenu,ViewportOrientation}.tsx`, `lib/chunkSelection.ts` (tool type), `lib/blenderMouseNavigation.ts` / `lib/cameraNavigation.ts` if event arbitration requires changes, and `assets/app.css` / `assets/viewport-appearance.css`. Own mode/tool controls, gestures, focus and scene overlay; provide component props to integration. Do not retire Chunk select until integration. |
| **C — Mine, Search and Quarry server regions** | New `backend/app/schemas/mining_region.py`, existing schemas `mining.py`, `mining_search.py`, `mining_quarry.py`; services `mining.py`, `mining_search.py`, `mining_quarry.py`, `mine_runtime.py`; `api/v1/endpoints/mining.py` if needed. Own matching `backend/tests/{api,unit}/test_mining*.py` except scan tests, and a region unit test. Deliver canonical run validator, membership/interval API, legacy/new job compatibility and query/cursor/reservation behavior. |
| **D — Stationary scan end to end** | `backend/app/{schemas,services}/mining_scan.py`, `api/v1/endpoints/mining_scan.py`, `schemas/telemetry.py`, `websockets/{computer,stationary_scan}.py`, `computers/main/controller/{stationary_scan,websocket}.lua`, `backend/tests/api/test_mining_scan.py` and `tests/lua/{stationary_scan,manual_heartbeat}_test.lua`. Consume C's membership API; tests cover both controller capabilities, selecting/merging exact rows and fencing. |
| **E — Panel integration and removal gate** | `components/{Map,MiningDraftPanel,MiningJobsPanel,MiningSearchPanel,MiningAreaFields,ChunkSelection,ChunkContextMenu}.tsx`, `hooks/useMiningJobs.ts`, `lib/miningArea.ts`, `tests/frontend/{mining,viewport-menus}-smoke.mjs` and legacy area tests as needed. Connect A/B to Mine review, Search survey/scan and Quarry entry/review/confirm. After both new paths verify, E takes over B's tool/menu files for the removal-only patch: remove standalone Chunk select menu item, overlay, context actions, and obsolete draft controls; keep any helpers still in use. Chunk alignment is optional and may be deferred. |

Start A and C independently; B can work against A's agreed interface, D
against C's interval contract. E owns `Map.tsx` throughout and lands retirement
after integrated verification of all paths. After the implementation commits,
the coordinating session assigns an independent reviewer for geometry
correctness, persisted compatibility, execution scope, and UI behavior.
Builders fix substantive findings in their owned paths, with repeat review
until only nits remain. Record test evidence and any remaining deployment or
in-game verification gaps.

## 5. Verification and release acceptance

- **Geometry fixtures:** For a triangular prism with
  `0 ≤ y ≤ x ≤ 3`, `0 ≤ z ≤ 1`, expect the six `(x,y,0)` cells with
  `x=0,1,2` and `0≤y≤x`, including diagonal centers. Mirror it through
  `x=0` and translate across negative X/Y/Z (cell reflection is `−x−1`);
  validate identical membership under that transform. Include a concave
  L-shaped extruded polygon with no notch cells, centers exactly on shared
  triangle edges, and close-but-outside centers. Exercise holes, touching or
  crossing triangles, duplicate faces, open wires, and a huge sparse AABB that
  fails before enumeration. Cuboid runs must agree with enumerated boxes.
- **Controls:** Empty draft creation; scoped restore of zero, one, exactly
  two, and three or more editable drafts, with absent/ineligible remembered
  IDs; name and draft persistence; Tab in the viewport vs. a form; Edit-only
  red controls, eyedropper accessibility, and cancellation on scope changes.
  On a seven-block axis two cuts produce thicknesses `2,2,3`; test all axes,
  screen-space tolerance, one-block and custom-shape rejection, wheel
  suppression, cancellation, exact union and inherited policy. Test snapped
  face and edge extrusion, ordered vertex fill and one-step Undo. Reload an
  incomplete wire draft and a deformed face; check persisted wire/triangle
  topology, no stale mask or confirm while incomplete, and Shape/Blocks
  toggling with identical submitted payload when valid.
- **End to end:** Place ores inside and immediately outside a stepped,
  concave, or disconnected region. Compare displayed Blocks coordinates,
  Search map and scan coverage/candidates, and actual Quarry sweep coordinates
  (top down, with differing layer widths and nonzero entry offset). Transfer
  an exact chosen ore result into Mine without starting work. Verify an
  in-shape Keep cell is absent from map/scan coverage and Quarry's cursor and
  dig targets. Change scope, log out, edit/switch the draft, or replace the
  active operation while the job POST is pending: no automatic Resume, no
  retirement of a different draft/revision, and the saved job is available
  paused. Include
  Mine overlapping policies, Keep override, stale Paint, frozen mapped vs.
  conditional unmapped, access reservation, rejected unapproved dig, protected
  block, return/recovery and legacy job resume. API rejection cases include
  invalid limits/order/overlaps/types, stale pages, cross-account or
  cross-world/dimension paths, and old-controller exact scan rejection.
- **Search and scanner boundaries:** Mutate terrain between exact Search
  batches; a response must reflect one snapshot, or retry/reject on a revision
  change. Serialize the largest clipped checkerboard/pathological exact scan
  with maximal supported ore types as the real WebSocket command; check it
  fits 128 KiB and carries no runs. Exercise the actual register, dispatch,
  sample, acknowledgement, and merge path. Verify mask ordering at the first
  and last bits, negative offsets, and byte boundaries, plus legacy scans,
  stale pose or expiry rejection, and the result row cap.
- **Commands** (from repo root unless shown otherwise):

  ```sh
  (cd frontend && yarn typecheck && yarn lint)
  node --experimental-strip-types --test tests/frontend/mining-geometry.test.mjs tests/frontend/mine-selection.test.mjs tests/frontend/mining-area.test.mjs tests/frontend/mining-access.test.mjs
  (cd backend && uv run pytest tests/api/test_mining*.py tests/unit/test_mining*.py)
  for test in mining stationary_scan geo_scanner manual_heartbeat; do lua "tests/lua/${test}_test.lua" || exit; done
  ```

  Run dependency setup per the repository README if needed. For browser smoke,
  run `yarn dev:web --host 127.0.0.1 --port 25173` from `frontend`, and launch
  Chromium with a fresh user-data directory and `--remote-debugging-port=19222`.
  Set `SMOKE_WEB=http://127.0.0.1:25173` and run
  `node tests/frontend/mining-smoke.mjs` and
  `node tests/frontend/viewport-menus-smoke.mjs`. Override `SMOKE_DEBUGGER`
  if using a different debugger port. Check visual hatch/terrain legibility
  in both camera projections. If a Minecraft server and scout are available,
  verify one exact stationary scan and one Quarry with a stepped boundary;
  report in-game verification separately from fixture results.
