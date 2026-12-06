# CC Controller viewport: plan from the latest experiments

This plan summarizes the conversation and updates the order of the experiments.
The [reviewed implementation plan](2026-12-06-viewport-performance.md) and
[specification](../../../../specs/viewport/2026-12-06-001-viewport-performance.md)
remain the source for scope, approvals, and acceptance gates.

## Goal and constraints

Load the entire mapped world and selected dimension automatically. Reduce
loading time, main-thread stalls, retained memory, and the GPU time needed
to draw a frame. Stonehill Castle should remain recognizable in one continuous
3D viewport. Fit and zoom-out must show already loaded terrain, in perspective
and orthographic views, without requiring visits or turtle focus. Keep the
last compatible mesh visible while its replacement builds.

Preserve exact block and face picking, edits, openings, and the whole-map
see-through filter, including interior faces revealed by fading. Keep observed
block state, manual overrides, known air, and unknown positions distinct.
Known air has no mesh, but confirms that a previously occupied cell was
cleared or that a neighbor cannot support an attachment. Never let a missing,
evicted, stale, or unauthorized section stand in for observed air.

## Starting point

| Area | What we know |
| --- | --- |
| Local `main` | Signed `1a33627` interleaves index pages with section reads. It still fetches JSON in batches of four sections and uses the existing 750 ms server watch cadence. The first scheduler trial advanced the second index page during a two-tab replay from 17.34 to 2.05 seconds; it did not improve late-page draw or nearby readiness in those individual runs. |
| Four vs. eight sections | On native WebGL 2, eight sections per request cut body reads from 44 to 23 and whole-scene readiness from 13.06–13.08 to 7.76–7.80 seconds on Wide Castle. The denser fixture went from 13.91 to 8.74 seconds in the first pair. Wide Castle needed roughly 20% fewer mesh builds. Single-tab runs had no 429s; the larger batch has not passed the two-tab gate. |
| Startup hitch | On Dense Castle, Chrome recorded main-thread tasks of 263 and 267 ms with four and eight sections respectively. Both ended before the app's fetch handler received the first section-body response. That rules out parsing or applying that response as the cause of those tasks; a trace with call stacks is still needed. |
| Exact packing | The [standalone representation probe](../../../../../scripts/viewport/probe-representations.mjs) is on `main` (`e901c06`). Four synthetic sections went from 391,453 to 7,600 raw bytes, or 16,703 to 445 bytes with gzip applied to both. The round trip preserves exact states, including air and unknown. These repetitive fixtures measure encoding size, not browser speed or memory; the live loader still uses JSON. |
| Whole-map visibility | The existing fixture loaded all 175 sections but failed the distant landmark pixel checks after Fit in both projections. A complete scene and a complete visible map are different milestones. |
| Renderer | On Arch Linux, desktop Chromium on Wayland verified native WebGPU on the RTX 3070; the earlier headless probe did not. The opt-in port is uncommitted on `perf/viewport-webgpu` after GPG signing timed out. WebGL 2 averaged 60 FPS during the textured Fit-and-write test versus 51–52 FPS on WebGPU; the native port also used more browser process memory. Exact hover picking, the fixture filter, live edits, and fallback to WebGL 2 were exercised. Full renderer parity, especially packaged Electron and real maps, remains open. |
| Stonehill Castle | No authorized capture was available. Wide Castle and Dense Castle are synthetic substitutes. The reported roughly 3 GB is still unattributed; fixture transfer bytes and browser memory are not estimates for Stonehill. |

The [frontend performance notes](../../../../frontend-performance.md) contain
the run details, commands, and limitations.

## Keep the pipeline costs separate

The server sends versioned block and air data, not meshes or block textures.
The browser applies revisions and prepares worker inputs. The worker uses
neighbor data to build greedy meshes and selects texture tile IDs, UVs, and
lighting attributes. The main thread installs those meshes and picking data
and submits draw commands. The GPU samples the shared atlas where fragments
are drawn and renders a shadow pass when enabled. A large texture tile does
not mean every texel is sampled for every face.

The worker, packed transport, packed residency, and render-command reuse
address different costs. Measure them independently before attributing a
loading, memory, or frame-time improvement.

## Implementation order

### 1. Finish loading and live-update validation (Package B)

- [ ] Run the eight-section candidate against `1a33627` on the same renderer and
  worker. Recheck first terrain, near and whole-map readiness, late-page draw,
  stationary near and distant edits, and frame tails. Keep 16³ sections as the
  units of editing, meshing, revision tracking, and culling; only the number of
  sections per request is changing.
- [ ] Run the two-tab, sustained-write comparison and injected `Retry-After`
  controls. Verify independent index/body cooldowns, late and older queued
  section progress, final revisions, deletion, and scope invalidation. Compare
  immediate watch replies separately before combining them with larger batches.
- [ ] Expose explicit discovery/known-extent and scope/readiness signals to the
  viewport. Treat WebSocket readiness, bodies received, meshes ready, and
  landmark pixels visible as separate milestones.
- [ ] Profile the startup hitch on both batch sizes with main-thread call stacks.
  Mark initialization, resource-pack and atlas setup, first index/body responses,
  response application, worker queue/build, mesh publication, and buffer upload.
  Optimize the work identified by the trace; do not assign a pre-response stall
  to the terrain payload.

### 2. Make the loaded map visible (Package C)

- [ ] Use validated extent and readiness from B to correct Fit, orbit range,
  clipping, and fog. Check distant landmarks in perspective and orthographic
  views both during discovery and after it settles. Recheck near views, updates,
  and filter transitions for disappearing terrain or seams.

### 3. Reduce data retained and interpreted (Package D)

- [ ] Prototype exact packed residency over the current JSON API first. Store one
  section origin and palette entries for exact block name, direction, observed
  state, and manual overrides. Use local cell indices with distinct air and
  unknown values. Compare dense and sparse layouts, and use a bitmap layout
  only if measured occupancy and lookup costs justify it.
- [ ] Feed compact sections to the worker instead of expanding the entire map
  into JavaScript objects and then packing them again. Expand only for callers
  that need details; cap and release any expanded cache. Keep exact neighbor
  data for shared faces and attachments, plus roof, occluder, and emitter
  information for lighting.
- [ ] Migrate consumers of the flat `world.blocks` view: bounds/Fit, picking and
  editing, filter counts and coordinate lists, lighting, and the route and
  mining tools. Keep compact whole-map coverage and limit the temporary overlap
  during mesh replacement and filter transitions.
- [ ] Compare packed transport against **compressed JSON** as a separate
  Package E experiment. Measure encoded bytes, server serialization,
  decode/apply time, temporary copies, and retained heap/backing buffers.
  Preserve revision and authorization checks and JSON compatibility. Try edit deltas only if
  whole-section refresh is measured as costly; require an exact base revision
  and recover with a full section on a mismatch.

### 4. Improve GPU and rendering performance (Package E)

- [ ] **Measure where frame time goes.** Use the same viewport size, camera
  path, terrain, pack, and lighting on WebGL 2 and native WebGPU. Cover
  idle, zoom, live edits, and filter on/off. Record CPU traversal/submission,
  draw calls, triangles and buffer uploads, and GPU timings for terrain,
  transparency, shadows and final compositing where supported. Record FPS and
  p95/p99 separately; hitting the display's refresh limit can hide a GPU gain.
- [ ] **Reduce GPU work on either backend.** Test reusing the shadow map when
  the light, shadow view, caster geometry, and caster materials are unchanged.
  Compare simpler distant texture sampling if the terrain pass is expensive,
  and exact mesh buffer compaction if upload or geometry cost dominates.
  Check silhouettes, alpha cutouts, picking, and filter output at matched views.
- [ ] **Reduce CPU draw submission.** Compare batching neighboring exact
  meshes on both backends and WebGPU render bundles for stable opaque terrain.
  Invalidate affected groups after mesh, visibility, or material changes. Keep
  transparent/faded terrain separately sorted and verify culling, picking,
  and live edits before scoring. Defer GPU-driven culling unless traces show
  culling is a bottleneck.
- [ ] Keep WebGL 2 as the baseline. Adopt improvements that pass on WebGL 2
  independently of the WebGPU decision. Keep lossy geometry behind Stonehill
  visual sign-off: the coarse prototype filled 15 of 23 opening samples.

Evaluate IndexedDB separately for warm reloads, with authorized at-rest scope
and reliable content identity; it saves RAM only if expanded data is released.

## When to promote a change

- Use the existing correctness and paired-run gates. For loading, target at
  least 20% faster near readiness and 15% faster whole-map readiness without
  regressing first terrain or edit latency beyond the agreed limits. For
  residency, target at least 20% less settled terrain memory in both filter
  modes without worsening frame tails or losing coverage. Report request
  volume, main/worker heap, backing buffers, mesh/picking/texture bytes, CPU
  submission, and p95/p99 and long-frame measures separately.
- Use Wide Castle and Dense Castle until authorized Stonehill data or a
  sanitized snapshot is available. Do not convert synthetic savings into a
  Stonehill result. Keep WebGPU experimental unless it passes native parity,
  device-loss/fallback, and matched performance gates.
- Use signed local commits and keep the existing delivery boundary: local
  merge, push, deployment, and private data capture each require separate
  authorization.
