# Viewport loading and memory

The [Stonehill viewport research](viewport/planning/viewport-performance/research/04-reconciliation.md) adds an isolated whole-map browser profile, packing and geometry controls, and a WebGPU availability check. The reported Stonehill memory figure remains unclassified; see the [reviewed implementation plan](viewport/planning/viewport-performance/implementation/2026-12-06-viewport-performance.md) for the matched baseline and acceptance gates.

## What the browser holds today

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

The viewport currently uses WebGL 2. WebGPU may reduce draw-call overhead
when many terrain sections are visible. It does not by itself change the
terrain requested over HTTP, CPU mesh building, or the map data retained in
RAM. The terrain atlas and lighting use Three.js's [WebGL-only shader
hook](https://threejs.org/docs/pages/Material.html#onBeforeCompile), so a
WebGPU prototype needs equivalent materials before the results are comparable.

Benchmark the same Stonehill snapshot, camera path, viewport resolution,
resource pack, lighting, and filter settings on both renderers. Run once
with updates idle and again with the same multi-turtle upload workload.
Measure average FPS and median, 95th-, and 99th-percentile frame times to
distinguish higher throughput from fewer long frames. Record the actual
graphics backend, browser, and GPU; keep fallback runs separate. Compare the
renderers before combining a renderer swap with changes to terrain storage
or distant geometry.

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
