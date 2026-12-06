# Wide Castle: initial viewport comparison control

**Status: package A baseline measured, 2026-12-06; signed checkpoint pending.** Source `b80c47e`, runner on `perf/viewport-performance`. [Evidence standard](../../evidence-standard.md) · [Package A](../briefs/A-baseline.md) · [Frozen workload](../../../../../../scripts/viewport/wide-castle.json).

## Scope and method

`Wide Castle` is an explicitly synthetic comparison world. It adds multiple index pages, different occupancy, opposite landmarks about 4,500 blocks apart, an open arch, known air, and an exact observed/manual property example. Its spatial range is intentionally much larger than the smoke fixture so it can expose the original overview's clipping. It is not sized from private Stonehill data. Source, viewport, pack and workload hashes are in each run JSON. Archived source is extracted under the per-run scratch directory with shared installed frontend dependencies, never by moving or modifying a checkout.

The loader's watch, index pages, section bodies, worker results, render-scene coverage and actual WebGL draw submissions have separate clocks. The local landmark positive and Fit readback use one 5×5 drawing-buffer patch per landmark after rendering, outside cadence windows. Draw-submission timestamps for changed block markers do not on their own prove pixels or exclude occlusion; do not treat them as presentation latency until a sentinel has a validated line of sight. Geometry bytes count unique attribute backing buffers on scene objects. Picking counts entries rather than pretending their byte size is known. Main/worker heap, process PSS, requested GL buffers and atlas bytes are separate instruments with overlaps, not numbers to sum blindly.

```bash
PROBE_FIXTURE=wide PROBE_APP_REVISION=b80c47e \
  PYTHON=/absolute/path/to/backend/.venv/bin/python \
  bash scripts/viewport/probe-browser.sh
```

The default smoke profile preserves the old 99-section comparison. The wide profile captures initial and signed-in reload separately and measures stationary and fit bursts through real REST writes. `PROBE_EXPECT_WIDE_VISIBLE=1` turns on the strict two-projection landmark check for a camera candidate; leave it unset when recording the known baseline failure. The replay mode (`PROBE_MODE=fairness`) is a separately scored same-account tab and REST workload. It cannot substitute for actual turtle telemetry, a native GPU or Stonehill fidelity.

## Initial controls

| Run on original application | Result | Limits |
| --- | --- | --- |
| Original smoke runner, `.IwBWlb` | 99 sections, 50,688 solids; all three 48-write terminal marker passes, empty control and IndexedDB hit/mismatch. 0.88 s from watch to first footer terrain, 10.87 s to the whole-worker-ready proxy; software WebGL 2. | Single control, earlier worker proxy; not pooled with later runner. |
| First wide control, `.8Gj0Zp` | The scene became ready, but the local landmark readback returned 0/25 magenta samples. | Excluded: the positive was below a higher seed platform; moved it above the platform and kept this negative separate. |
| Wide exploratory run, `.miK5uY` | 174 sections, 55,580 solids, 4,648 known air. Cold first draw/near scene/whole scene 0.85/10.44/17.05 s from watch; warm 0.66/10.46/16.81 s. Local positive 25/25; the two outlying landmarks contributed 0/25 each in both Fit projections. | One preliminary run before final marker positions and air-only addition. Rendering readiness passed, actual far Fit visibility did not. Older distant edit fetched after 5.00 s; no matched draw before sampling, so presentation remains unmeasured in this run. |
| First replay attempt, `.IHfJfG` | Private backend logs show two authenticated client sockets, but the second tab exposed no injected JavaScript probe on final collection. | Excluded. Failed to measure both tabs, independent of server behavior. |
| Second replay attempt, `.IyAsWV` | A Network listener attached through the primary target also failed its secondary-body observation check. | Excluded. Use an independent DevTools connection to the second tab to collect its actual network requests. |
| Third replay attempt, `.16llYG` | Independent second target navigation succeeded, but no body was observed after immediately putting the first tab back in front. | Excluded. The second tab now runs its first camera frame in the foreground before the primary tab resumes its scoring view. |
| Above-budget replay, `.6yteBo` | Both tabs were observed. 3,141 writes in about 120 seconds, 307 shared body reads and 24 index reads, no 429. | About 26 writes/sec rather than the declared 16: early timer wakes replayed a slot. Each slot now runs at most once and the script records missed slots. Keep the run as a stress observation, not the fixed replay control. |

## Frozen wide fixture profile

**MEASURED**, n = 1 cold + 1 signed-in reload in the same browser profile, `.1k8vha/results.jsonl`. 175 indexed sections, 174 drawing sections plus one air-only section, 55,580 solids and 4,649 known air. Chromium 156 software WebGL 2 (ANGLE SwiftShader), drawing buffer `884×548`, DPR 1. Manifest SHA-256 `3f751a836f833cc9a2aa48b09c006fae4e951c86a0ae39e41a4dba5a53a75d70`, pack `e1d04b2f1cab866c15421eed1af7351df9eff32b371e2d952b1d009ce56a8f95`.

| Metric | Cold | Signed-in reload |
| --- | ---: | ---: |
| Watch to first terrain draw submission | 0.83 s | 0.65 s |
| Watch to near scene ready | 10.34 s | 10.33 s |
| Watch to whole scene ready | 17.17 s | 17.26 s |
| Section index pages | 96 + 79 | 96 + 79 |

The second cold index request started 11.96 s after the first. The two local late-page sentinel sections submitted draws about 12.86/12.89 s after the first index request, while standing still. The later older-sentinel REST edit took 5.14 s from HTTP success to body and 5.31 s to a matching draw submission, compared with 0.71–1.35 s for four near tags. These are baseline diagnostics, not a pass against G2's sustained-load or pixel presentation gates.

The local color control yielded 25/25 magenta samples before Fit, 16/25 after perspective Fit and 14/25 after orthographic Fit. Both far landmarks remained at 0/25 and outside the Fit clip bounds in both projections. There was no corresponding failure in scene readiness. Empty-world switch removed all scene geometry and picking entries.

| Memory and cadence, one ordered profile | Filter off | Filter on |
| --- | ---: | ---: |
| Main post-GC heap | 17.84 MiB | 21.20 MiB |
| Main backing allocation | 14.54 MiB | 11.84 MiB |
| Worker post-GC heap (one target) | 1.57 MiB | 1.14 MiB |
| Distinct CPU geometry attribute buffers | 7.27 MiB | 8.66 MiB |
| Pick lookup entries | 55,580 | 55,580 |
| Requested GL buffers | 7.08 MiB | 8.14 MiB |
| Renderer process group PSS | 231.89 MiB | 228.53 MiB |
| Stationary burst p95/p99 | 66.7 / 66.8 ms (64 intervals) | 83.3 / 83.4 ms (55 intervals) |

The atlas was 665,856 requested base RGBA bytes in both settings. Values reflect the diagnostic instrument, short software-rendered samples and preceding operations; the simultaneous rise in live geometry and fall in total backing allocation is why these categories must stay separate. Draw instrumentation adds per-frame work; keep it identical across compared runs.

## Two-tab replay control

**MEASURED**, n = 1 two-minute replay, `.BWEV8L/results.jsonl`. One Chromium profile and account; the second tab was brought to the foreground until its first successful section read, then the primary became the scoring tab. Four independent write lanes ran 477 of 480 offered ticks, yielding 1,908 near writes and one distinct older-queue marker, all HTTP 200. A missed tick was skipped. Across both tabs there were 306 body and 24 index requests, no 429; the rolling one-minute maxima were 172 and 13 respectively.

In the primary tab the two first index requests started 17.34 s apart. The late-page sentinel submitted a draw 25.01 s after the index pass began, and the older mutation matched a draw submission 27.17 s after its successful HTTP response. Both occurred while writes were active. 476 writes had a matching draw submission, 1,433 were superseded without one observed, and none remained unresolved under that accounting. These clocks and the scope-switch control are sufficient to baseline the first scheduling trials. They do not certify production fairness, a comparison on real turtle ingestion, actual sentinel pixel response, or any candidate's performance result.

**Candidate handoff.** The 11.96-second first-page gap is consistent with `terrainChunks.ts` allowing an index read only when the distant body queue is empty. Isolate page fairness from watch wake-up and batch size before scoring their combination. `api.ts` already exposes `APIError.retryAfter`; use it for a controlled cooldown rather than changing shared limits. The profile measures the app through its ordinary endpoint, worker and WebGL paths; it does not change their code.

L0 rechecks: 15/15 `block-store` and `live-map-performance` frontend tests; 10/10 in-memory `test_terrain.py`/`test_progressive_loading.py` backend cases. JavaScript, Bash and Python instrument syntax and local document links checked.

The final runner also passed the original smoke fixture (`.55hBs8`): 99 sections/50,688 solids, first draw/near scene/whole scene 0.79/9.62/10.36 s from the watch, 48/48 successful writes in each of three bursts, all 50,688 blocks in the Fit footer, and zero scene sections on the empty world.

All targets in this record are disposable PostgreSQL and Chromium services on loopback or a private Unix socket. Per-run raw JSON is in `/tmp/opencode/cc-viewport-probe.*`; no live database, account, browser profile or resource pack was used.
