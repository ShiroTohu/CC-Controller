# Review record: viewport-performance

**Status: research and planning review, 2026-12-06.** Baseline source `b80c47e`. The working snapshots below contain documentation and probes only.

## Specification review

Target: [proposed decision](../../../../design-decisions/2026-12-06/001-exact-viewport-coverage-first.md), [specification](../../../../../specs/viewport/2026-12-06-001-viewport-performance.md), and [research reconciliation](../../research/04-reconciliation.md). Reviewer: independent read-only subagent with no implementation or research-track assignment.

### Round 1: changes required

| Finding | Severity | Disposition in round-two snapshot |
| --- | --- | --- |
| Ready section counts can pass while camera limits or fog hide distant terrain. Include enclosed zero-face sections. | High | G1 now exercises distant landmarks, two projections and appearance, early Fit behavior and valid non-drawing revisions; reconciliation cites the fixed visibility limits. |
| Whole-map filter cohorts can overrun RAM or starve under updates. | High | §5 defines cut, seam, supersession and stale-display rules; G1 measures transition progress, exact picks and overlap during cross-boundary writes and retoggles. |
| Initial near benefit did not prove distant service or rate-limit recovery. | High | G2 splits index/body/publish progress, names a minimum two-tab offered workload and `Retry-After` checks, bounds watch query work, and includes empty/rapid-watch tests. |
| Same-ID visibility invalidation and delayed deletion could resurrect data. | Medium | §3 and G1 treat these as explicit correctness transitions for the chunk and legacy paths. |
| A small synthetic run and CPU readiness proxies cannot qualify scale, transient memory or stalls. | Medium | G0–G3 add corpus dimensions, real telemetry when claiming upload effects, direct presentation and stalls, peaks and original plus incremental comparisons. |
| Pay for a WebGPU shader port only after adapter and bottleneck preflight; preserve the product renderer fallback. | Medium | §5 and G5 put both preflight checks first and distinguish fallback from the renderer-family diagnostic. |

### Round 2: two changes required

The independent reviewer rechecked the revised spec and closed the camera, filter, scope and WebGPU findings. Two residual medium findings on the same working snapshot were accepted and fixed for round 3.

| Finding | Disposition |
| --- | --- |
| Writers do not acknowledge a section revision; measuring only displayed edits understates p95. | §6 now defines REST response-to-presentation, isolated post-commit markers for telemetry if available, predeclared latency sentinels and exhaustive accounting of other writes. |
| Lane throughput can hide starvation of a particular old section or late index page. | G2 now requires both sentinels to present within predeclared deadlines during a sustained near burst; the overload run explicitly separates blocked and eligible time. |

### Round 3: NITPICKS ONLY

The independent spec reviewer verified the two changes under §6/G2 and closed both residual findings. No substantive spec finding remains; launch approval and measurement gates are still open.

## Implementation plan review

Target: [implementation plan](../2026-12-06-viewport-performance.md), [harness](../01-local-test-harness.md), [briefs](../briefs/_shared-phase-1.md) and both goal prompts. Reviewer: a fresh independent read-only subagent with no prior research track or spec review.

### Round 1: changes required

| Finding | Severity | Disposition in round-two snapshot |
| --- | --- | --- |
| Full G1 sign-off was circular across B, C and D. | High | §6 maps package G1 slices and measured-stop dependencies; §5.4 permits scoped integration after applicable proof and §5.5 makes full G1 a final gate. |
| B lacked ownership of scope and distant-publication consumers, and early Fit lacked a completion signal. | High | B owns minimal App/Map/Block/worker changes and hands off scope epoch and discovery status to C/D. |
| The original wide view could accidentally count as an invalid performance comparison. | Medium | A freezes common runner and manifest; whole renderable time is independent of Fit pixels. G2 uses observable sentinels and original clipping is a G1 failure, not timing. |
| Package checks and final integrated checks were ambiguous. | Medium | Named modules in live briefs, full frontend and final builds at §5.5, plus all integrated G1 and committed diff checking. |
| Pytest and optional browser stress startup were underspecified. | Medium | Harness uses a single absolute locked backend interpreter and a separate explicit Vite dev/disposable Chromium command with cleanup. |
| Packed transport had no promotion criterion. | Medium | E keeps it scratch-only without approved addendum, matched compressed JSON, and applicable G1/G2 and incremental performance criteria. |

### Round 2: NITPICKS ONLY

The independent reviewer closed all six findings on the revised plan snapshot. The lead applied both documentation nits (Bash command fence; frame-cadence windows for the no-readback rule). The optional isolated Vite dev/Chromium stress command passed, as did full frontend tests and typecheck and the two isolated backend test modules. No build approval or Stonehill/native hardware gate was inferred from review.

## Final integrated code review

Not run. Implementation has not been approved or started.
