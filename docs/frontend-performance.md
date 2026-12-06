# Viewport loading and memory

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

## Plan for bounded loading and RAM

1. **Keep detailed terrain around the view.** Request camera-centered sections
   by visibility and distance, with a small preload margin. Keep a limited
   cache for nearby and recently viewed sections so a small camera move
   doesn't constantly reload them. Evict distant block and known-air data,
   picking indexes, worker data, and mesh buffers when they leave the budget.
   Do not use the whole-map index as an instruction to download every section.
2. **Keep the context that rendering actually needs.** Load sections rather
   than individual visible faces. Keep adjacent cells for face culling,
   picking, and short-range block light. Skylight currently uses roofs from
   all loaded heights; a bounded viewport needs compact column-roof data or
   another explicit way to preserve that context. An unloaded cell stays
   unknown; it is not air.
3. **Load filter results on demand.** Fetch type counts and paginated
   coordinates from the server for the current world, dimension, and account.
   Query the latest visible observation per coordinate so overwritten and
   private blocks are handled consistently. Keep the solid/faded behavior
   inside nearby sections. For distant matches, load a result page or markers
   until the user focuses an occurrence; then fetch the section and its local
   context. A broad filter must not recreate a full-world RAM load.
4. **Move whole-world operations off the resident render data.** Block lists,
   map framing, route previews, and mining tools currently read `world.blocks`.
   Give each operation the counts, bounds, or scoped terrain it needs before
   making that array a bounded viewport cache. Nearby picking and block
   editing must continue to work across live updates and eviction.
5. **Prioritize and report the real load.** Send revisions promptly for a
   new view, spend the request budget on nearby sections first, and
   back off when the API is busy. Keep the controls usable while a
   **Loading nearby terrain…** status reflects actual mesh progress.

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
In a long pan-and-return run, resident terrain and geometry should level off
instead of growing with the total mapped area. Confirm that returning to
an evicted area reloads it and that stationary live updates still reach
the renderer.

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

It mounts an isolated fixture with 50,000 blocks and synthetic telemetry—no API,
Minecraft connection, or account credentials are used. It checks rendering progress,
terrain mesh reuse, overload resynchronization, and authorization-reset safety.
