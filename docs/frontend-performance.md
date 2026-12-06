# Viewport loading and memory

The [Stonehill viewport research](viewport/planning/viewport-performance/research/04-reconciliation.md) adds an isolated whole-map browser profile, packing and geometry controls, and a WebGPU availability check. The reported Stonehill memory figure remains unclassified; see the [reviewed implementation plan](viewport/planning/viewport-performance/implementation/2026-12-06-viewport-performance.md) for the matched baseline and acceptance gates.

See [the plan from the latest experiments](viewport/planning/viewport-performance/implementation/2026-12-06-viewport-performance-next-steps.md) for the current implementation order.

## What the signed baseline browser holds

The viewport eventually loads **all mapped terrain visible to the account in the
selected world and dimension**. That means stored observations from the turtles
and map edits, not every block in the Minecraft save. It first watches the
5×3×5 sections around the camera's focus, then pages through the whole map's
section index and fetches the remaining sections in the background. A section
moving out of view drops out of the fast watch; its already loaded data stays
in the browser until the world changes or the page is reloaded.

Loaded data includes solid block records, known air, section revisions, and a
flat block array that references the indexed records. The renderer also keeps
meshes and picking data for loaded sections. Camera culling skips drawing
out-of-view meshes; it does not free their buffers or block data. The worker's
block-group cache is bounded separately and does not cap the world data in the
main thread. The footer's **Blocks** count reflects the camera view, including
occluded blocks, and is not the number of cells held in memory.

**Block filter** currently counts and searches the loaded block array. It draws
selected types as solid and the rest as faded terrain. It does not reduce the
terrain downloaded or retained, and the two render layers can add geometry and
picking work. The coordinate list for a type also comes from the loaded array.

The [world WebSocket](../frontend/src/renderer/src/hooks/useWorldStream.ts) sends
live device/log events and the revision numbers for watched terrain sections.
The [terrain loader](../frontend/src/renderer/src/lib/terrainChunks.ts) reads
actual block and known-air payloads via `POST /api/v1/blocks/chunks`. It uses
`GET /api/v1/blocks/chunk-index` to discover mapped sections in the background.

## Loading measurements and fixes

In an isolated Chromium/PostgreSQL test with 38,400 blocks in 75 watched
sections, timing started when the viewport requested its first area:

| Measurement | Current terrain requests | Prototype |
| --- | ---: | ---: |
| First terrain visible | 0.74 s | 0.43 s |
| All nearby meshes ready | 7.33 s | 3.01 s |
| Terrain section requests | 19 | 10 |

The prototype sent section revisions immediately for a new watch and used
larger, more closely spaced nearby batches. It loaded the same data and was
**not deployed**. The current loader polls watched revisions every 750 ms and
fetches four sections per request, with at least 250 ms between successful
batches. The loading indicator can clear once the world stream is live,
before any terrain mesh is visible.

A separate two-turtle test found that a stationary nearby edit appeared in
0.9 seconds and a distant edit appeared in 8.7 seconds. After focusing the
distant turtle, the next edit there appeared in 1.0 second. The camera assigns
nearby sections to the faster watch; after the whole-map index pass, distant
updates wait for the next pass, which is scheduled 15 seconds later.

The live-rendering fix (`fde5f6f`) keeps the previous mesh on screen while a
replacement builds. A build already underway can finish during continuous
uploads, queued revisions are coalesced per section, and some worker time
is reserved for older queued sections. A stationary browser regression
reproduced sections disappearing before the fix and verified progress with
overlapping updates afterward.

### Section size and request size

The mesh worker builds one 16×16×16 section at a time. Those section boundaries
let the viewport replace an edited area and cull terrain without rebuilding
the whole map. The number of sections bundled into a single HTTP read is
independent: the current client asks for four and the API allows eight.

The worker removes greedy mesh generation from the main thread. The main
thread still handles decoded responses, updates cell indexes, packs worker
inputs, and publishes finished meshes. Batching more sections can reduce HTTP
and database round trips while making individual responses larger. The loader
can use bigger requests without changing picking, section geometry, or which
cells are known air.

The isolated batch trial compares the signed `1a33627` loader against an
archived copy requesting up to eight sections. It uses the same worker,
WebGL 2 renderer, known-air data, and 250 ms request pacing. Reproduce it in
a visible Wayland browser with `PROBE_MODE=loading`, `PROBE_NATIVE_GPU=1`,
`PROBE_APP_REVISION=1a33627`, and `PROBE_FIXTURE=wide` (or `dense` for the
denser nearby sections). Run `scripts/viewport/probe-browser.sh` once with
`PROBE_BODY_BATCH_SIZE` unset and once with `PROBE_BODY_BATCH_SIZE=8`.

| Fixture | Sections per request | Nearby scene | Whole scene | Body reads | Largest body | Longest frame after first body request |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Wide Castle (2 runs) | 4 | 8.71–8.72 s | 13.06–13.08 s | 44 | 137 kB | 33–50 ms |
| Wide Castle (2 runs) | 8 | 5.53 s | 7.76–7.80 s | 23 | 270 kB | 33–300 ms |
| Dense Castle (1 pair) | 4 | 9.51 s | 13.91 s | 44 | 607 kB | 33 ms |
| Dense Castle (1 pair) | 8 | 6.65 s | 8.74 s | 23 | 742 kB | 300 ms |

Scene times are relative to the first viewport watch. Both variants obtained
all 175 sections, including the same 4,649 known-air cells, with no HTTP 429s
in these single-tab loading runs. Total terrain transfer was 3.68 MB on Wide
Castle and 5.54 MB on Dense Castle. The Wide Castle worker also completed
about 20% fewer mesh jobs with eight-section reads. Loading p95 stayed at
16.8 ms, but the eight-section variant had gaps of about 300 ms in one Wide
Castle repeat and in the Dense Castle run.

A diagnostic repeat of Dense Castle recorded the long frames alongside HTTP
request timestamps and main-thread long tasks. Both variants had a roughly
300 ms frame gap before the fetch handler received the first body response:
the long tasks lasted 263 ms with four sections and 267 ms with eight. The eight-section run
also had an earlier long task before its first body request. Those stalls
cannot be attributed to parsing or meshing the larger responses. The follow-up
trace below identifies the startup work.

## Local feature branch results

These experiments use synthetic terrain. The signed baseline remains `1a33627`.

### Loading, authorization, and startup stalls

- In the first two-tab comparison, eight-section reads advanced the late-page
  draw from **14.49 to 9.32 seconds** and the older edit from **14.45 to 9.11
  seconds**. Peak body reads per minute fell from 167 to 151, with no 429s or
  unresolved edits in either run. A subsequent two-tab run of the integrated
  branch on offscreen native WebGL 2 reached 10.26 and 10.17 seconds
  respectively, with a peak of 149 reads per minute and zero unresolved edits
  or 429s. The different launch mode makes it a separate correctness run.
- Replying immediately to the first watch, with four-section requests, yielded
  **13.21 seconds** for the whole scene versus 13.06–13.08 seconds in the four-section
  controls. Combining it with eight-section requests yielded **7.60 seconds**
  versus 7.76–7.80 seconds with eight alone. The sample does not establish a
  benefit from immediate replies independently. The branch now wakes on the
  first nonempty watch, since an empty initial watch can precede the camera's
  subscription. Retargeting still uses the 750 ms cadence.
- The viewport now distinguishes initial discovery and section downloads from
  a live WebSocket. In a real browser, a member started with 174 shared terrain
  meshes. Revoking sharing with the same world and dimension IDs removed the old
  canvas; releasing a held old body left zero terrain meshes and zero pick entries.
  The legacy snapshot control drew all 99 sections and 50,688 solids with
  no terrain HTTP requests; the see-through filter still worked.
- The browser retry controls injected a single `429` with `Retry-After: 2`
  into each lane in turn. During the index cooldown, four body reads started;
  during the body cooldown, the next eligible index page arrived. Neither
  retry started early, and both runs finished the initial scene.
- A source-mapped Dense Castle run attributed a **407 ms** task to WebGL context
  and extension setup (389 leaf samples), and a **263 ms** task to the first
  shader program query (239 samples in `getProgramInfoLog`). The app started
  the first body request at 1,056 ms and received its response at 1,092 ms in
  that run. Larger payloads do not explain either stall. These are CPU stack
  samples around synchronous browser/driver calls, not GPU execution timings.
  A follow-up offscreen Vulkan pair reported no startup tasks over 50 ms
  with shader diagnostics enabled or disabled. That launch mode did not
  reproduce the Wayland stall; shader diagnostics remain enabled in the app.

For the browser controls, set `PROBE_FIXTURE=wide` and use `PROBE_MODE=scope`
or `PROBE_MODE=loading` with `PROBE_RETRY_LANE=index` or `body`. Use
`PROBE_MODE=legacy` with `PROBE_FIXTURE=smoke` for the snapshot path.

### Wide Fit and exact terrain storage

Fit now uses the extent of loaded blocks and mesh bounds, and the wide view
extends the orbit, clip and fog ranges. The dedicated browser fixture covers
landmarks at x = −2,246, 6, and 2,246. It uses 15×15 marker tops so they remain
several pixels wide at overview scale. All three markers produced visible
pixels in perspective and orthographic Fit and after zooming out further.
This verifies wide visibility on the fixture; Stonehill shape and opening
fidelity still need a matched view.

Fit also keeps the last local revision watch instead of starting a watch at
the map center. In two offscreen Wide Castle replays, the four terminal edits
near the previous focus drew 0.61–1.16 seconds after the write response,
versus 15.52–15.98 seconds when Fit moved the watch away. The filtered
overview burst had a 116.7 ms p99 in the first run with the faster updates
and 16.8 ms on repeat. The edit-latency improvement reproduced; the frame
tail needs more paired runs.

The progressive path stores exact section palettes and sorted local cell
indices. Observed state and manual state stay separate. A separate compact
known-air list preserves the difference between observed air and unknown.
The see-through filter partitions compact sections; mesh jobs receive those
sections directly and use a bounded worker cache. Picking uses the section
snapshot associated with the displayed mesh. Existing JSON and legacy
WebSocket snapshots still work.

One matched offscreen native WebGL 2 pair compared the same Wide Castle build
with object maps and a flat view versus packed residency. Both drew 174 terrain
meshes, kept all 55,580 pickable cells and 4,649 known-air cells, and used the
same 7.24 MB of scene geometry. Both retained a 16.8 ms or better sampled p99
at idle, with the filter on and off. After forced garbage collection:

| Main thread counter | Object storage, filter off | Packed, filter off | Object storage, filter on | Packed, filter on |
| --- | ---: | ---: | ---: | ---: |
| Live JS heap | 19.11 MB | 14.18 MB | 22.86 MB | 16.07 MB |
| Backing storage | 14.19 MB | 14.66 MB | 18.21 MB | 23.19 MB |
| Heap + backing storage | 33.30 MB | 28.84 MB | 41.07 MB | 39.26 MB |

Worker heap stayed similar. Whole-browser process-tree PSS fell from 647 to
520 MiB with the filter off and rose from 648 to 668 MiB with it on. These
short samples include browser, renderer and GPU-process allocations, and
the filtered backing-store increase is unattributed. The pair verifies the
heap reduction but does not qualify the 20% retained-memory gate in both
filter modes.

The standalone [representation probe](../scripts/viewport/probe-representations.mjs)
compares compressed wire formats separately. For the small, repetitive
four-section batch, gzip JSON was 16,703 bytes versus 445 bytes for the adaptive
packed format. On Node, gzip+encode took a median 4.02 vs. 1.67 ms; decode
and apply after decompression took 6.92 vs. 4.24 ms. The adaptive format
selected dense for the nearly full section, bitmap for sparse observations
and air, and sparse for the smallest section. That measures a synthetic codec
in Node; the authenticated API still sends JSON.

### GPU work: shadow reuse and exact indices

On Chromium 156 with ANGLE Vulkan on the RTX 3070, WebGL 2 reused the shadow
map when the light and casters were stationary. The native paired fixture
held the scene, pack, camera, and fixed night lighting constant; the control
forced shadow updates every frame.

| Workload | Terrain shadow draws, always → reused | CPU render-call p50 | GPU viewport p50 |
| --- | ---: | ---: | ---: |
| Idle | 9,240 → 0 | 1.6 → 1.2 ms | 0.135 → 0.103 ms |
| Filter on, idle | 9,000 → 0 | 1.8 → 1.9 ms | 0.207 → 0.128 ms |
| Filter on, Fit and 48 writes | 10,359 → 2,802 | 2.6 → 2.4 ms | 0.113 → 0.073 ms |

Cadence held 60 FPS in both variants. GPU timings are from WebGL elapsed-time
queries (10–19 samples per viewport workload). With reuse, the stationary
shadow pass was skipped; during writes the sampled shadow pass still ran.
The filtered viewport captures were pixel-identical and all four terminal
edits drew. These timings do not include compositor work. The exact geometry
also now uses 16-bit indices where no vertex reaches WebGL's reserved index,
cutting Wide Castle's index buffers from 762,408 to 381,204 bytes (381 kB
saved in both the CPU index arrays and their GPU uploads). Dense partial-shape
sections retain 32-bit indices. No geometry is simplified.

Run the branch GPU comparison with `PROBE_MODE=renderer`, `PROBE_FIXTURE=wide`,
`PROBE_NATIVE_GPU=offscreen`, `PROBE_GPU_TIMING=1`, and
`PROBE_RENDERER_LIGHTING=1`. Set `PROBE_SHADOW_ALWAYS=1` for the control.
Verify the reported renderer before scoring the result. Batching and WebGPU
render bundles have not been measured here; WebGL 2 remains the default.

## Viewport behavior to preserve

**Zooming out should show all mapped terrain in the selected world and
dimension.** It should be the same 3D viewport, with the castle and surrounding
terrain still recognizable, without having to visit each area or focus a
turtle there first. Simpler distant textures are acceptable. Whether any
geometry can be simplified without noticeably changing the view is still
open. Initial terrain can arrive incrementally; once it has appeared, moving
or zooming should not make an area disappear while its higher detail loads.

## Directions to investigate for lower RAM

1. **Separate whole-map rendering from full per-block data.** Compare storing
   terrain in packed sections (for example, numeric block type and variant
   IDs) with keeping compact, versioned section meshes for the whole view.
   The browser can load the whole map in the background without retaining
   every block's object, inspection properties, and picking indexes. Keep a
   bounded cache for data or buffers that only help at close range. The
   compact representation still grows with the map; measure its per-section
   cost and the size of the high-detail cache separately.
2. **Simplify distant textures separately.** This can reduce distant visual
   noise and shading cost. It does not release per-cell records, and
   sampling a simpler texture from the same resident atlas does not shrink
   that atlas. Keep the terrain shape and colors recognizable while judging
   these changes separately from RAM savings.
3. **Keep filters and details independent of full-world object retention.**
   Preserve the solid/faded view for block types across the mapped terrain.
   Compare using compact material IDs already present in the map with fetching
   scoped match data. Fetch counts, paginated coordinates and detailed block
   properties separately if useful; querying a filter should not have to
   reload all nearby and distant block records. Use the latest observation
   visible to the account at each coordinate.
4. **Check operations that use full block data today.** Block lists, map
   framing, route previews, and mining tools read `world.blocks`. Give each
   the counts, bounds, or scoped terrain it needs. Keep neighbors available
   for face culling, picking, and lighting. Skylight currently needs roof
   data from every loaded height; preserve that context if full cell records
   are released. A cell absent from detailed data is unknown unless it has
   been observed as air.
5. **Prioritize visible terrain without making visibility a loading gate.**
   Handle new nearby revision watches promptly and give them priority for
   regular updates. Keep loading compact distant terrain in the background,
   with controls usable and a status that reflects when terrain is actually
   ready to draw.

### Stonehill Castle baseline to capture

Reported usage is **about 3 GB of RAM**. The current retention policy can
explain why memory grows as more terrain is mapped, but the reported figure
does not establish how much is terrain, geometry, resource packs, or other
browser allocations.

Record the browser renderer's process memory, JavaScript heap, geometry
buffer bytes, and resident/rendered section and cell counts separately.
Capture time to first mesh and time to settle after initial load, focusing
a distant turtle, and switching worlds. Repeat with the same resource pack
and block filter, with turtles idle and with multiple turtles uploading.
A zoom-out with a stationary camera should show the full explored area once
background loading has settled. In a long pan-and-return run, high-detail data
should level off instead of growing with every area visited. Measure how the
whole-map representation grows as observations accumulate. Verify that
stationary live updates, filter results, and inspection still work.

### WebGL 2 versus WebGPU

WebGL 2 is the default. In the local prototype, **World settings → Use WebGPU (experimental)** requests
a hardware adapter for the viewport; if it cannot initialize or the device is
lost, the viewport returns to WebGL 2 and reports the fallback. The WebGPU
code and its Three.js node materials load only when requested. Both renderers
use the same terrain requests, CPU meshing, and picking data.

On Arch Linux with desktop Chromium 156 on Wayland, the app obtained a native NVIDIA
Ampere WebGPU device on the RTX 3070. The original headless Chromium probe used
SwiftShader and could not get a WebGPU adapter. Keep that software result and
the native viewport timings separate.

The matched **Wide Castle** fixture had 175 indexed sections, 55,580 solid
cells, and 4,649 known-air cells. Both backends loaded all 175 sections and
created 174 terrain meshes (one section was air-only). Both picked the same
nearby landmark and showed the solid and faded terrain in the same filter view.
The native shots preserve the terrain silhouettes and checkerboard, with
differences in background tone and transparency blending. The existing distant
Fit and fog limitation still applies.

| Workload | WebGL 2 FPS | WebGPU FPS | WebGL 2 p95 / p99 | WebGPU p95 / p99 |
| --- | ---: | ---: | ---: | ---: |
| Textures, idle | 60.0 | 56.4 | 16.8 / 16.8 ms | 33.3 / 33.3 ms |
| Textures, filter on and idle | 60.0 | 58.5 | 16.8 / 16.8 ms | 16.8 / 33.4 ms |
| Textures, filter on, Fit and 48 writes | 60.0 | 52.0 | 16.8 / 16.8 ms | 33.3 / 66.7 ms |
| Night sky and soft shadows, idle | 60.0 | 56.0 | 16.8 / 16.8 ms | 33.4 / 33.4 ms |
| Night sky and soft shadows, filter on and idle | 60.0 | 58.5 | 16.8 / 16.9 ms | 16.8 / 33.3 ms |
| Night sky and soft shadows, filter on, Fit and 48 writes | 60.0 | 52.6 | 16.8 / 16.8 ms | 33.3 / 50.0 ms |

Median frame intervals were 16.7 ms in all cases. In the textured Fit-and-write
case, median CPU render-call time rose from 1.3 to 3.2 ms. With soft shadows
it rose from 1.6 to 4.9 ms, and the longest WebGPU frame interval was 250 ms.
Both backends submitted updated meshes for all four terminal edits. These
were short runs on a 60 Hz display with a 1,200×800 browser viewport and an
884×548 drawing buffer.

Both backends transferred 3,681,902 bytes of terrain bodies. In the textured
runs, the complete scene was ready 13.34 s after the first watch on WebGL 2
and 12.99 s on WebGPU. Discovery can already be underway before the first
watch, so this small difference does not establish faster loading. After
loading, browser process-tree PSS was 663 MiB on WebGL 2 versus 710 MiB on
WebGPU, and live main-thread JS heap after GC was 18.4 versus 21.7 MiB.
Process PSS includes browser and GPU-process memory; it does not measure VRAM.

A repeat WebGPU run averaged 51.2 FPS in the textured Fit-and-write case
and had a 317 ms maximum interval. The same run switched back to WebGL 2
through World settings without renderer errors. The software-browser control
also fell back to WebGL 2 and reported the unavailable hardware adapter.

To reproduce the native comparison on Wayland, keep the disposable browser
window visible on the same display for both runs. A fullscreen application can
occlude it and stop animation callbacks even if the tab reports itself visible.

```sh
for renderer in webgl2 webgpu; do
  PROBE_FIXTURE=wide PROBE_MODE=renderer PROBE_NATIVE_GPU=1 \
    PROBE_RENDERER="$renderer" bash scripts/viewport/probe-browser.sh
done
```

Set `PYTHON` to the backend virtualenv's Python if it is not under `backend/.venv`.
Set `PROBE_RENDERER_LIGHTING=1` for the fixed night sky and soft-shadow case.
The probe records the actual backend, frame cadence, CPU time inside the render
call, and process memory. It also saves matching screenshots, checks a nearby
textured landmark and its exact hover coordinates, and exercises the see-through
filter and live writes. Frame intervals measure browser animation callback cadence;
CPU render-call duration is a separate measurement and does not measure GPU
completion. These short fixture runs do not establish performance or memory
usage on Stonehill Castle, or complete parity for every resource pack and tool.

## Live map responsiveness

Live telemetry is applied in ordered batches at up to 10 Hz (about 100 ms of
additional display latency). Terrain is indexed by coordinates; repeated solid
observations and air reports for already-empty cells do not invalidate its buffers.
Cell indexes are structurally shared by chunk: a batch copies only touched chunk
cell maps, using numeric local addresses rather than allocating global coordinate
strings for every cell. The renderer consumes changed-chunk metadata instead of
regrouping the full world on every update. Version markers do not retain previous
world indexes. Unchanged chunk arrays and geometry remain shared.

Terrain uses **16×16×16 greedy surface meshes**. Shared internal faces are removed,
and adjacent exposed faces with the same material are merged into rectangles.
Unchanged chunks keep their GPU buffers; an edit invalidates its chunk and immediate
occupied neighbors so faces at chunk boundaries stay correct. Hover picking and
viewport statistics reject unrelated chunks before doing detailed work.
See [terrain meshing](terrain-meshing.md) for the algorithm, counters, and limits.

If the browser queues over 4,096 events without applying a batch (for example in
an overloaded or background tab), the live connection is re-established for an
authoritative snapshot. This is a **pending-event bound, not a map-cell limit**.
Authorization changes discard queued updates before clearing private map data.

These changes reduce update-burst stalls. Large maps, many visible blocks,
software WebGL, and slow GPUs can still be expensive. If temporary freezes persist,
record a browser Performance trace during a stall, along with the block count and
whether Minecraft is running on the same machine. A normal RAM reading alone does
not exclude CPU, rendering, or garbage-collection stalls.

## Allocation spikes and garbage collection

The former update path copied the entire coordinate Map and rebuilt temporary
chunk groups even for one changed cell. Greedy geometry reduced GPU vertices but
did not remove that JavaScript allocation churn. Large temporary heaps followed
by collection can cause a memory sawtooth and UI pauses without a permanent leak.

A local Node/V8 reproduction with 100,000 solid cells and 100 single-cell update
batches measured the following before/after the chunk-local index change:

| Measurement | Full-map copy/regroup | Chunk-local updates |
| --- | ---: | ---: |
| Peak sampled JavaScript heap | 173 MB | 49 MB |
| Retained heap after explicit GC | 27 MB | 20 MB |
| Slowest batch | 150 ms | 5 ms |

These are illustrative measurements from one run, **not Firefox measurements,
memory caps, or a guarantee about a real user's profile**. They cover state updates
and chunk grouping, not WebGL, snapshot parsing, or total process/GPU memory.
A repeat with `fde5f6f` retained 20 MB of JavaScript heap after explicit
GC, with a 45 MB sampled peak. It likewise excludes mesh buffers and browser
process overhead, so it cannot be compared directly with the Stonehill reading.
Reproduce with:

```sh
node --expose-gc --experimental-strip-types tests/frontend/map-allocation-benchmark.mjs
```

The chunk directory is still shallow-copied, and the compatibility flat block
array still allocates one array of references per changed batch. Large snapshots,
very sparse maps, total loaded-map size, and geometry construction
still have allocation costs. If severe spikes remain, export a Firefox profile
covering the spike/collection and report the peak value and whether its counter is
JavaScript heap or process memory. Review profiles for sensitive URLs before sharing.

From the repository root, run the unit/stress regressions:

```sh
node --experimental-strip-types --test tests/frontend/*.test.mjs
```

For the optional frontend-only browser stress check, start Vite on port 15173 and
Chromium with remote debugging on port 19222, then run:

```sh
node tests/frontend/live-map-stress.mjs
```

It mounts an isolated fixture with 50,000 blocks and synthetic telemetry, without an
API, Minecraft connection, or account credentials. It checks rendering progress,
terrain mesh reuse, overload resynchronization, and authorization-reset safety.
