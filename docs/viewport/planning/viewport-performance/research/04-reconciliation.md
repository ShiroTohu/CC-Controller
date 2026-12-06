# Keep coverage exact first; measure each source of cost separately

**Status: authoritative research synthesis, 2026-12-06.** Baseline `b80c47e`; labels use the [evidence standard](../evidence-standard.md). Rulings below are recommendations for review, not implementation approval.

## What is authoritative, and what it supersedes

| Question | Authority | Supersedes |
| --- | --- | --- |
| 0. Coverage and refinement | [00 §§2–6](00-prior-art.md#2-industry-standard-approach-and-the-viewports-requirements) and §1 below | The assumption that view-dependent streaming or an opaque shell alone can satisfy the product. |
| 1. Baseline load, residency and stalls | [01 browser evidence](01-browser-retention.md) and §2 below | No existing timing: distinguish the two fixtures and the reported Stonehill number. |
| 2. Cells, meshes and cache | [02 §§1–3](02-compact-representations.md#1-the-table) and §3 below | The assumption that raw payload savings estimate RAM or warm-cache value, or that a coarse wall retains castle openings. |
| 3. WebGPU | [03 §§1–3](03-webgpu.md#1-measured-backend-and-frame-cadence) and §4 below | The assumption that API presence, software WebGL, or Three's renderer wrapper proves native WebGPU performance. |

## How to read §§1–5

`MEASURED` identifies a scoped observation with a denominator in the corresponding note. `INFERRED` is a proposed application of evidence; `UNMEASURED` marks a gate. Timings with different workload, devices or clock boundaries are not pooled.

## 1. Coverage and fidelity

**INFERRED.** Mirror Distant Horizons and Cesium's readiness-before-replacement behavior and separate coverage from high-detail residency. Use the existing dimension-wide discovery path to progressively fill all authorized mapped terrain; view, focus and watches prioritize work only. Start with exact greedy geometry instead of making coarse geometry necessary. The product requires arches, roofs, openings and a see-through filter whose solid matches can be behind faded blocks across section boundaries.

**MEASURED controls, 02 §1.** One `2³` occupancy-coarsening projection filled 15 of 23 openings in an 80-sample synthetic wall. An exact wall round-trip changed 0 of 80 samples. Two differently named opaque cells spanning a boundary exposed two extra faces after filtering. Therefore keep exact pickable cells and the interior faces required by the fade rule. Distant textures can simplify without changing geometry; a new geometry LOD stays behind explicit visual and filter gates. A pressure or miss event can remove expanded data only where renderable coverage remains.

**MEASURED static, reconciliation sweep.** `Map.tsx:424,1335–1343`, `cameraNavigation.ts:106–153` and `WorldGrid.tsx:7–25` impose a fixed orbit limit, fixed clipping planes and distance/haze terms. The small fixture does not exercise those limits. **INFERRED:** Use a wide fixture beyond the existing view limits as a negative control for the coverage gate and show actual landmark pixels; render-ready is insufficient.

## 2. Loading and memory

**MEASURED, 01 prior controls.** A 75-section, 38,400-solid fixture highlighted pacing: 7.33 s to nearby meshes fell to 3.01 s with an isolated immediate-watch/larger-batch prototype, one reload per variant. This is the smallest independently testable first change. It says nothing about saturated PostgreSQL, multiple tabs, GPU headroom or Stonehill heap. A prior single near/far/refocused edit each reached presentation at 0.9/8.7/1.0 s respectively. Keep the fixed behavior of retaining compatible meshes during replacement and coalescing queued revisions.

**MEASURED, 01 new browser fixture.** In the quiet-gated 99-section/50,688-cell run the watch-to-first-footer, nearby-worker and whole-map-worker proxies were 1.11, 10.00 and 10.75 s (n = 1 isolated reload; the earlier run was 0.92, 9.77 and 10.45 s). Both reached all 50,688 cells in the frustum during the filtered frame-world burst. In the quiet-gated run post-GC main heap was 16.57 MiB with the filter off and 20.47 MiB after selecting stone; live worker outputs were 1.51 and 2.99 MiB. The original run's renderer group is a separate PSS sample. The off/on snapshots are ordered with different preceding work. The data support checking both layers, but neither attribute block/index overhead precisely nor explain Stonehill.

**INFERRED.** Budget queued bytes and reserve a turn for background work; verify both watched and unattended distant revisions. Use separate clocks for auth/boot, initial terrain watch, first presented pixels, exact near readiness, whole-map renderable readiness, and edit to presentation. “All mapped” means every section in the current authenticated index including known-air-only and deletion handling; a footer count, a request queue draining, or one camera image cannot alone certify coverage.

**MEASURED static, reconciliation sweep.** `backend/app/api/v1/endpoints/blocks.py:39–52` uses per-user 240/minute chunk and 120/minute index limits (burst 40/12); `backend/app/schemas/terrain.py:20–26` caps a chunk batch at eight sections. `backend/app/core/rate_limits.py:81–92` provides `Retry-After`. Watch query work is separate. `terrainChunks.ts:79–103,187–205` ties index progress to scheduling and an initial watch. Include explicit distant lane service and throttle recovery, not just quiet convergence.

**MEASURED static, spec review follow-up.** The REST write handler returns a block response rather than a section revision (`blocks.py:84–89`, `block_service.py:36–48,109–128`); routine turtle `block` ingestion commits without a success reply (`computer.py:142–151,409–412`). **INFERRED:** Use response-to-presentation for tagged REST writes or an isolated post-commit marker for real telemetry. Scoring only whatever happens to survive coalescing would condition away a latency failure.

**UNMEASURED.** The reported Stonehill ~3 GB has no definition or attribution. Acquire an authorized reproducible Stonehill baseline first, or report synthetic results as such. Compare main and worker heaps and retained paths, backing buffers, renderer process footprint and requested GPU resources without adding overlapping categories. Toggle the same filter and use the same stationary/camera and mutation traces in both variants.

## 3. Exact representation and disk

**MEASURED, 02 §§0–1.** Six synthetic sections and one four-section batch establish exact equivalence and encoding sizes, not runtime cost. The same batch went from 391,453 to 7,600 raw bytes and 16,703 to 445 gzip bytes, but the smallest raw encoding did not always win compressed. The exact mesh experiment saved 456 index bytes on one 228-index wall with checked 16-bit indices. These are different experiments with different denominators.

**INFERRED.** Prototype exact section residency over the existing HTTP contract first; use dense and sparse contenders and require a measured case for a bitmap mode. Keep unknown, known air, observed state and manual overrides distinct; retain per-section dependencies and the latest authorized winner. Cut over actual `world.blocks` callers before claiming memory savings. Compare packed wire encoding against compressed JSON only after a matched transfer/decode baseline. If exact mesh or picking bytes dominate, work on checked-width indices/local attributes and precise section-local queries before silhouette-changing LOD.

**MEASURED static, reconciliation sweep.** The live worker lets compatible in-flight results deliver while later requests queue (`terrainMesher.ts:32–37,64–70`). The stream handles authorization closes separately from disconnects (`useWorldStream.ts:141–159`), and `App.tsx:199–205` keys the map by IDs. **INFERRED:** Preserve authorized same-generation progress, but clear counts, picks, render data and late work when effective visibility changes at the same IDs. A pending filter needs its own compatible publication rules and a measured transition budget.

**INFERRED.** Treat IndexedDB as a bounded, discardable warm-load candidate. It cannot reduce resident memory without actual release, nor certify what an account may see. The current pre-body version query is intentionally not a persistent content guarantee; require a consistent authenticated version/body pair and a reset-safe identity before reuse, and permission before private at-rest data. Compare no disk, cold disk, warm valid, stale, missing, denied and corrupt records with actual request/read/clone costs.

**MEASURED storage control, 01.** In one run IndexedDB put and immediately read 99 synthetic `4096`-byte entries in 6.9 and 3.2 ms, with a revision-key miss control. It verifies a local primitive only. Cache hit distributions, cold or warm app speedups and RAM under a disk-backed policy remain unmeasured.

## 4. Renderer

**MEASURED, 03 §§1–2.** One standalone toy run, 120 intervals, proved software WebGL2 and no usable WebGPU adapter for the launch. A CPU-only WebGPU-coordinate check also found an actual near-plane discrepancy in turtle selection and visibility stats. Both matter more than an exposed API flag. Do not compare a software renderer or fallback run against native hardware as the backend A/B.

**INFERRED.** Keep WebGL 2 as the renderer for transport and residency comparisons. Only after native adapter availability and pixel/feature parity, pair a WebGPU candidate with the current WebGL renderer on identical content and updates; use the new renderer forced to WebGL 2 as a diagnostic control. Require the custom atlas, cutouts, light/shadow, grid, sky and mining shader and clip-space behavior to pass before timing. Retain the current renderer when capability or results fail the gate.

## 5. Conflicts and open decisions

| Apparent conflict | Reconciliation and next evidence |
| --- | --- |
| Prior art uses coarse first, while exact geometry comes first here. | Keep the general replacement and budget pattern; the coarse wall and interior filter controls justify starting with exact geometry. Try protected simplification only if measured residency or frame limits remain. |
| Dense sections can be very small; sparse styles and air differ by section. | Choose by measured resident cost and lookup/update CPU, and use actual compressed HTTP samples before selecting a transport codec. No raw-size winner mandates a browser data structure or vice versa. |
| A cache can avoid fetching bytes, yet reads and decoding still cost time and RAM. | Separate cold/valid-warm/rejected-warm timings and retain a no-cache control; require identity, consistency and privacy first. |
| Current view gets priority but must not starve whole-map fill. | Make a first matched baseline for immediate watches, bounded batches and background service. Use the current watch/index design as control, and compare whole-map time and distant updates along with near time. |
| The toy WebGL2 scene hits refresh pace; the actual viewport may stall. | Scene complexity and workload differ. No extrapolation; use frame traces with update replay, backend identity and per-run tails. |

Real Stonehill capture, geometry sign-off, packed resident-memory and compressed transport gains, persistent-cache savings, and native WebGPU gains all remain **UNMEASURED**. None is a prerequisite to preserve the current app or complete this planning review; each controls whether its corresponding experiment can be promoted.
