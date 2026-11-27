# Live map responsiveness

Live telemetry is applied in ordered batches at up to 10 Hz (about 100 ms of
additional display latency). Terrain is indexed by coordinates; repeated solid
observations and air reports for already-empty cells do not invalidate its buffers.
Each batch copies changed terrain once rather than once per incoming observation.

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
