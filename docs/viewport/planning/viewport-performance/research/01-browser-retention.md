# The viewport retains terrain outside the camera watch

**Status: research, 2026-12-06.** Decision: which memory and loading costs to address first. [Evidence standard](../evidence-standard.md). Baseline source `b80c47e`.

**Headline, MEASURED.** One instrumented Chromium/PostgreSQL run filled 99 sections with 50,688 solids from a stationary 75-section watch. From the watch, the footer first reported terrain after 0.92 s; nearby and whole-map worker-readiness proxies arrived at 9.77 s and 10.45 s. Framing the map during a separate filtered write burst showed all 50,688 cells in the footer. The Stonehill figure is not a measured attribution; retention, presentation, and live-edit progress require separate metrics.

## 0 Method, and what it does not cover

**MEASURED (static, denominators not applicable).** Inspect [`terrainChunks.ts`](../../../../../frontend/src/renderer/src/lib/terrainChunks.ts), [`blockStore.ts`](../../../../../frontend/src/renderer/src/lib/blockStore.ts), [`Block.tsx`](../../../../../frontend/src/renderer/src/components/Block.tsx), [`terrainMesh.worker.ts`](../../../../../frontend/src/renderer/src/lib/terrainMesh.worker.ts), and [`terrainAtlas.ts`](../../../../../frontend/src/renderer/src/lib/terrainAtlas.ts). Use the existing timing and allocator tables in [frontend performance](../../../../frontend-performance.md). Use [`probe-browser.sh`](../../../../../scripts/viewport/probe-browser.sh) for new metrics. It builds the real app, creates a private Unix-socket PostgreSQL cluster and loopback-only Uvicorn/Vite pair, installs a generated resource pack in a disposable Chromium profile, and never touches the live save, credentials, API, or database. The host has no authorized attached Stonehill browser session available to this probe.

**Method.** The fixture has 75 watched sections and 24 distant ones, 512 solid cells per section with regular 4×4 material patches, 50,688 solids total, no known-air entries, and a 128-tile generated 32×32 pack. Four separate mutation lanes use real authenticated `PUT /api/v1/blocks/{x}/{y}/{z}` requests against the private API, 12 rounds with 260 ms spacing after the previous responses, 48 attempts per pass. They exercise terrain revision triggers, polling, fetches and remeshing; they are not a replay of turtle telemetry. The filter-on pass selects stone and fades other materials. Both filter settings ran stationary idle and write passes; a separate filtered write pass framed the world with Home. The first pass was always filter off, and the original short idle sample after toggling the filter may include pending rebuilds. Treat the runs as workload observations rather than a controlled order-independent filter effect.

**Instruments.** CDP reports main-target `usedSize` and separate `backingStorageSize`. Idle capture is after forced GC; the burst snapshot at 900 ms is without forced GC. Neither attributes block/index instances or covers all worker heap. Linux PSS sums readable renderer children of the private browser (including other targets in that browser); it is not a pure per-tab figure. A weak-reference census sums live worker-output backing buffers without retaining them; those bytes may already be in the CDP backing total. A WebGL wrapper counts requested `bufferData` byte lengths minus calls to delete those buffers, including non-terrain draws; some geometry stays CPU-only until drawn. The largest canvas upload is converted to base RGBA bytes, not full GPU residency. Timing begins at the first nonempty terrain watch; the footer is a 4 Hz visibility proxy and near/whole milestones are unique worker keys plus an animation frame, not per-pixel presentation or a promise every section is in the camera frustum. Frame intervals come from rAF on software WebGL only.

## Browser and IndexedDB observations

**MEASURED, baseline `b80c47e`, one instrumented run** `/tmp/opencode/cc-viewport-probe.DJYjrf/results.jsonl`, Chromium `156.0.8078.47`, ANGLE SwiftShader WebGL 2, `884×548` drawing buffer (`1200×800` emulated screen, DPR 1), Node `26.12.1`, PostgreSQL `18.6`. The same application and controls are in the probe scripts. Each browser row is one point sample; MiB is divided by `2²⁰`.

| Phase | Main JS heap MiB | Main backing MiB | Renderer group PSS MiB | Live worker output / GL requested buffers MiB |
| --- | ---: | ---: | ---: | ---: |
| Signed out, post-GC | 4.99 | 2.06 | 193.12 | Not sampled |
| Filter off, post-GC | 16.68 | 3.76 | 235.01 | 1.52 / 0.61 |
| Filter off, stationary burst snapshot | 20.63 | 4.07 | 250.40 | Not sampled |
| Filter on, post-GC | 19.61 | 4.00 | 256.09 | 1.77 / 1.13 |
| Filter on, stationary burst snapshot | 24.83 | 4.78 | 291.76 | Not sampled |
| Filter on, before frame-world input in burst | 31.72 | 6.66 | 296.61 | Not sampled |
| Switched to empty world, post-GC | 11.69 | 2.23 | 244.13 | 0.011 worker output / not sampled |

The atlas canvas measured `665,856` base RGBA bytes (`408×408`) in both filter settings. Before the first write burst, the browser made 26 chunk requests (`3,301,965` bytes by resource timing `encodedBodySize`, excluding headers/index traffic). From the first HTTP chunk request instead of the first watch, the three terrain milestones were 0.31 s, 9.17 s and 9.84 s. The signed-out and empty checks show why renderer PSS, including allocator retention, cannot be interpreted as live terrain objects. The empty control reduced worker-output coverage to 11,136 backing bytes; it did not prove every stopped worker or old buffer had been reclaimed.

| Phase | rAF intervals | Average FPS | p50 / p95 / p99 | Write/progress control |
| --- | ---: | ---: | --- | --- |
| Filter off, stationary idle | 88 | 45.1 | 16.7 / 33.4 / 33.4 ms | No writes |
| Filter off, stationary burst | 156 | 42.0 | 16.7 / 33.4 / 33.5 ms | 48/48 HTTP writes; first qualifying worker result after 0.39 s |
| Filter on, stationary idle | 65 | 33.1 | 33.3 / 33.4 / 33.4 ms | No writes; possible late filter settling |
| Filter on, stationary burst | 109 | 28.3 | 33.3 / 50.0 / 50.0 ms | 48/48 HTTP writes; first qualifying worker result after 0.49 s |
| Filter on, fit during burst | 150 | 41.1 | 16.7 / 33.4 / 50.1 ms | 48/48 HTTP writes; first qualifying worker result after 0.32 s; footer reached 50,688 |

The write interval was 260 ms plus response time; the bursts lasted about 3.7–3.9 s each (48 writes, about 12–13 writes/s total, four touched sections). The worker times track the first matching returned update, not all accepted revisions or rendered pixels. Four-Hz count samples can miss shorter holes; the front-to-back fade effect, off-screen targets during writes, and exact per-section presentation require the browser harness extensions in the plan.

**MEASURED, separate quiet-gated run, n = 1** (`/tmp/opencode/cc-viewport-probe.NP4PJ6/results.jsonl`). After requiring an 800 ms worker-quiet period before idle sampling, the same baseline recorded 1.11 / 10.00 / 10.75 s from the watch, and the same 26 requests, body bytes and frame-world footer maximum. Filter-off versus filter-on post-GC main heap was 16.57 versus 20.47 MiB, worker-output buffers 1.51 versus 2.99 MiB, and requested GL buffers 0.61 versus 1.66 MiB. Stationary idle: 45.1 (88 intervals) versus 30.0 FPS (58 intervals), p95 33.4 versus 33.4 ms, p99 33.4 versus 50.0 ms. Stationary bursts: 43.0 (159 intervals) versus 27.3 FPS (101 intervals), p95 33.4 versus 50.0 ms, p99 33.4 versus 50.1 ms. The filtered frame-world burst reached all cells and registered 39.6 FPS over 144 intervals, p95 33.4 ms, p99 50.0 ms. All three bursts accepted 48/48 writes. The rerun preserves the same order and short sample limits and is reported independently. Only total browser PSS is comparable within this rerun: its first revision of command-line redaction grouped child types as `other` on this host.

**MEASURED, terminal-marker check, n = 1** (`/tmp/opencode/cc-viewport-probe.VTrC9b/results.jsonl`). With separate final-write markers, each pass accepted 48/48 writes and all 4/4 terminal markers reached the worker; 8, 8 and 4 section/material marker combinations respectively were seen during the active windows. The filtered fit still reached 50,688 in the footer. Main heap off/on was 16.71/19.76 MiB post-GC and 19.43/25.55 MiB at the sampled stationary burst point; renderer-group PSS was 240.93/273.47 MiB post-GC and 249.51/279.94 MiB during those bursts. Live worker-output buffers were 1.51/2.94 MiB post-GC, and requested GL buffers 0.61/1.66 MiB. From the watch, the three load proxies were 0.47/9.24/9.95 s. Stationary burst FPS was 41.8/27.8 (156/107 intervals; p95 33.4/50.0 ms, p99 33.4/50.0 ms); filter-on fit was 41.1 FPS (150 intervals; p95 33.4 ms, p99 50.0 ms). The setup again ran one ordered off/on sequence and cannot characterize p99 on Stonehill or causally apportion GPU and JavaScript time.

**MEASURED storage-only control, n = 1 transaction of each kind.** On the same browser after switching to the empty world, 99 generated `4096`-byte values (`405,504` total bytes) took 0.7 ms to open the scratch IndexedDB, 6.9 ms to put in one transaction and 3.2 ms to get in one immediately following transaction. All 99 exact keys passed the probe's length/marker check and a mismatched revision key missed. This is neither a reload/restart test nor a matched terrain-cache speedup; it excludes terrain validation, network contrast, clone residency after publication, storage pressure and actual production payloads.

The quiet-gated rerun repeated both storage controls with open/put/get times of 0.8/4.9/2.1 ms (n = 1 of each). The terminal-marker run repeated them at 0.7/3.6/1.9 ms (n = 1 of each). Keep the runs separate.

## What scales and what does not

| Claim | Label | Evidence |
| --- | --- | --- |
| The browser continues fetching outside the watch until it exhausts the scoped section index | MEASURED (static) | `loadIndex` and `drain` in `terrainChunks.ts`; watch changes discard obsolete queued work outside the watch, but do not evict loaded data. `clear()` does reset the store. |
| The loaded solid and air indexes, flat reference array, per-mesh pick maps, and resident CPU geometry are different costs | MEASURED (static) | `blockStore.ts` and `Block.tsx` (`finished`, `BufferGeometry`, and `blockLookup`). Arrays and indexes can share references or the same typed-array backing; summing them as unrelated allocations double counts. |
| Current block filtering changes geometry and auxiliary CPU work, not the amount of world fetched | MEASURED (static) | `filterBlockTypes`, `TerrainBlocks`, and `BlockTypeFilter`; normal and faded results share underlying objects but can generate separate meshes and picking structures. |
| The pack is one shared atlas plus derived textures, not one texture per block | MEASURED (static) | `terrainAtlas.ts`; `CanvasTexture` with nearest filtering and no mipmaps. Software texture upload estimates from the local fixture are not Stonehill data. |
| Normal world changes clear terrain rather than preserving an intentional warm cache | MEASURED (static) | `App` keys `Map` by account/world/dimension; stream teardown invokes `terrain.clear()` and disposes owned mesher state. A controlled world switch checks whether the instrument still sees old data. |

## Earlier controls to retain, not rerun

| Claim | Label | Evidence |
| --- | --- | --- |
| Request pacing dominated a near-area load | MEASURED in the prior fixture, `n=1` timed signed-in reload per variant | 38,400 solids, 75 nearby sections. From subscription: first visible 0.74 vs 0.43 s, near meshes 7.33 vs 3.01 s, 19 vs 10 requests. Rechecked the `signed-in reload` rows of `/tmp/opencode/cc-load-profile.m35bOE/{baseline,variant-repeat}.txt`; the other rows are sign-in starts and not pooled. The isolated build used larger/closer batches and immediate replies. The values do not estimate whole-world speed or supported multi-tab rates. |
| Camera movement is not needed for a watched edit to render, but refocusing moves an area into the fast lane | MEASURED, `n=1` stationary near edit, distant edit and focused edit | Earlier real Chromium/PostgreSQL reproduction in `docs/frontend-performance.md`: 0.9 s nearby, 8.7 s distant stationary, 1.0 s after focusing. Separate frontend stress control confirmed prior section disappearance under overlapping edits and verified the fix in `fde5f6f`. |

## What could not be measured, and what each needs

- **UNMEASURED:** Whether the reported Stonehill 3 GB is renderer private memory, total browser footprint, JS heap, or GPU allocation. Run an authorized same-machine Stonehill snapshot and correlate its renderer process OS footprint with per-target heap, capped worker/cache counts, section counts, and draw/upload counters.
- **UNMEASURED:** Exact JS bytes for block records versus indexes in the production browser. Aggregate heap subtraction includes scene and framework overhead; take a redacted retained-size heap census against both an empty world and defined data benchmarks for attribution. Do not add a worker weak-reference census, WebGL allocation calls, and process RSS.
- **UNMEASURED:** Browser/GPU limits on the real user device, actual resource pack size, and interaction with Minecraft. Reuse a fixed camera replay on real hardware, with the same pack, filter, section revisions and client concurrency. Geometry fidelity needs actual Stonehill screenshot pairs with arches and openings.

**Tension.** The filter-on experiment increases mesh bytes and shifts frame cadence, but the separate fit run also changed camera work. Measuring before workers quiet down understates the filter's settled mesh footprint in this fixture. Use quiet gates and separate stationary and moving comparisons; do not attribute the entire tail difference to the filter or to the GPU.

## Failed and discarded runs

- First seed attempt aborted before serving because SQLAlchemy URL stringification escaped the socket-directory component; the safety guard compared the wrong representation. Use `engine.url.query['host']`. No browser samples were recorded and the isolated PostgreSQL instance was stopped.
- A browser run aborted because a readiness expression returned a DOM element to CDP's by-value serializer instead of a boolean. The harness now converts readiness expressions in-page; the interrupted run is not a comparable sample.
- Two load attempts reached section readiness without a measured atlas upload: the fixture ZIP lacked required `pack.mcmeta`; the positive control excluded them. A reload attempt then sampled the previous document before its navigation completed. The probe now gates on the new navigation. The first successful run logged process argument strings as keys for these disposable children; recorded figures are aggregated, and the probe now emits only process-type totals.
- A repeat reached the write bursts but did not observe a matching worker result in the short fit window. Alternating the same two materials could leave the last state equal to the preceding burst and let revision coalescing hide all intermediate writes. The probe now assigns a distinct final marker per burst, reports active-window progress separately and waits for all four markers to reach a worker result after the burst. The failed run was excluded from timing summaries.

## Reproducing this

```sh
PYTHON=/absolute/path/to/backend/.venv/bin/python bash scripts/viewport/probe-browser.sh
```

The script leaves disposable logs and the synthetic JSONL result under a unique `/tmp/opencode/cc-viewport-probe.*` directory and stops its child services. It never uses the currently running Compose endpoints or browser profile.

## Related

- [Framing](../2026-12-06-viewport-performance-at-scale.md)
- [Evidence standard](../evidence-standard.md)
- [Current frontend behavior and previous measurements](../../../../frontend-performance.md)
