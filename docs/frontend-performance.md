# Live map responsiveness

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

These changes reduce update-burst stalls; they do not guarantee a particular FPS
or bound the total map loaded by the browser. Large snapshots, many visible blocks,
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
