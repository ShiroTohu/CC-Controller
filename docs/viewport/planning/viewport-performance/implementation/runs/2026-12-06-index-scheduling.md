# Wide Castle: isolate fair index scheduling

**Status: first B candidate measured, 2026-12-06; full loading gate remains open.** [Evidence standard](../../evidence-standard.md) · [Baseline](2026-12-06-wide-castle-baseline.md) · [Package B](../briefs/B-fair-loading.md).

The first candidate changes the frontend terrain loader only. It permits discovery before a camera has supplied a section, services subsequent index pages alongside chunk bodies, preserves near-body priority, and gives index and body requests separate retry deadlines. It still requests at most four section bodies at once and uses the current server watch cadence. Index inventory queued for bodies remains bounded by a page watermark. The branch has no camera, storage format, or renderer change.

## Proof

Deterministic mocked HTTP tests cover no-focus initial discovery, an index page progressing with a prior backlog, near-body priority, and separate cooldowns in both directions. The browser observations use the signed Package A fixture (`626f208`), the same runner and pack on software WebGL 2. The wide Fit check remains a separate visual observation. A single profile plus a single two-tab replay per variant is a diagnostic comparison, not the six-pair acceptance run.

```bash
node --experimental-strip-types --test tests/frontend/terrain-chunks.test.mjs
PROBE_FIXTURE=wide PYTHON=/absolute/path/to/backend/.venv/bin/python bash scripts/viewport/probe-browser.sh
PROBE_FIXTURE=wide PROBE_MODE=fairness PYTHON=/absolute/path/to/backend/.venv/bin/python bash scripts/viewport/probe-browser.sh
```

## Observed comparison

**MEASURED**, `n = 1` cold and one signed-in reload per variant, plus one replay per variant. The candidate's artifacts are `.xz5Uyr/results.jsonl` and `.UcjjLi/results.jsonl` under `/tmp/opencode/cc-viewport-probe.*`. Both use 175 sections, 55,580 solids, 4,649 known-air positions, and the unchanged viewport/pack.

| Metric | Baseline | First candidate |
| --- | ---: | ---: |
| Time between first two index requests, cold | 11.96 s | 1.88 s |
| Time between first two index requests, sustained two-tab replay | 17.34 s | 2.05 s |
| Watch to first draw, cold / warm | 0.83 / 0.65 s | 0.19 / 0.17 s |
| Watch to near scene ready, cold / warm | 10.34 / 10.33 s | 11.25 / 11.43 s |
| Watch to whole scene ready, cold / warm | 17.17 / 17.26 s | 16.47 / 16.84 s |
| Late-page draw after first index request, two-tab replay | 25.01 s | 27.03 s |
| Older edit acknowledgment to draw, two-tab replay | 27.17 s | 26.68 s |
| Older edit acknowledgment to draw, stationary profile | 5.31 s | 10.47 s |
| Combined body / index reads, two-tab run | 306 / 24 | 296 / 32 |
| HTTP 429 responses, two-tab run | 0 | 0 |

The absolute time from navigation to first cold draw was also lower (2.01 to 1.45 s), so the shorter watch-relative interval did not come only from moving the watch clock. The replay acknowledged all 1,913 candidate writes (478 of 480 offered near ticks plus one distant marker). Both candidate sentinels submitted draws during active writes, and no acknowledged write remained unresolved under the probe's coalescing accounting. Draw submission does not certify pixel presentation. Both wide Fit landmarks still failed their pixel gates in the original view, as expected for this transport-only change.

**Disposition:** retain this as an isolated signed candidate on the local feature branch. Earlier pagination alone does not make late sections render earlier, and nearby and stationary distant timings regressed in these individual runs. This candidate does not satisfy G2. Keep the six-pair promotion gate and evaluate larger bounded body batches and watch wake-up separately before accepting the scheduler.
