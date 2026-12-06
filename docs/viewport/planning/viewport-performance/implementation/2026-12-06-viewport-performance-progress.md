# viewport-performance: progress

The lead appends results, authorization, decisions and closeouts. See the [plan](2026-12-06-viewport-performance.md) and [goal](2026-12-06-viewport-performance-goal.md).

## For the user

- **2026-12-06 17:44 AEST, prioritize fair loading and exact data.** Browser and encoding probes justify comparing these first. Coarse geometry lost openings; matched Stonehill memory and native WebGPU remain open. Raw codec bytes and software renderer results cannot qualify those outcomes.
- **2026-12-06 17:44 AEST, signing is pending.** Signing timed out waiting for the configured GPG key. The planning branch and working changes remain local; no signing policy changed.

## Packages

| Package | State | Branch | Integrated | Evidence |
| --- | --- | --- | --- | --- |
| A | Approval pending | `perf/viewport-performance` proposed | No | [Baseline instruments](../research/01-browser-retention.md) |
| B | Approval and A pending | Same proposed branch | No | [Pacing research](../research/04-reconciliation.md#2-loading-and-memory) |
| C | Approval and B pending | Same proposed branch | No | [G1 wide view and fidelity](../../../../specs/viewport/2026-12-06-001-viewport-performance.md#6-build-and-acceptance-gates) |
| D | Approval and C pending | Same proposed branch | No | [Exact representation controls](../research/02-compact-representations.md) |
| E | Conditional; no candidate approved | Scratch first | No | [Technique review](00-technique-review.md) |

## Declined findings

None. Spec review dispositions are in [the review record](notes/review-record.md).

## The research run record

Research branch `research/viewport-performance`, application baseline `b80c47e`. Browser smoke, deterministic codec/geometry, storage-only control, renderer availability and targeted tests are indexed in [runs](runs/README.md) and research notes. No implementation run has started.

## What was left

Stonehill access/baseline and visible landmark tests on its world, actual telemetry workload, resident data and stall improvements, validated disk persistence, native WebGPU comparison, authorized implementation and any local release. Refer to the spec and plan gates when these become runnable.

## Ticks

### Tick 1, 2026-12-06, research through spec review

The three isolated browser samples observed automatic coverage; the final run used distinct terminal markers and an empty-world control. Packing round-tripped exact sections but the coarse wall control failed fidelity. Independent spec review closed substantive issues in round 3. The stage-3 plan is awaiting its separate closeout and implementation remains unapproved.

### Tick 2, 2026-12-06 17:57 AEST, plan review and proof commands

The separate plan reviewer closed all substantive findings in round 2. Verified the documented isolated frontend stress command, TypeScript checks, 275 frontend tests and 10 SQLite-backed API/WebSocket tests. The GPG key is still locked; the branch contains the reviewed working files without a new commit. Implementation and publication remain pending approval.

### Tick 3, 2026-12-06 18:11 AEST, signed local research and planning

On the user's retry, GPG signed and verified the research pack (`e901c06`) and the decision/spec (`cf12ef8`). The reviewed plan and this ledger follow in a separate signed local commit. No implementation, merge, push or deployment was requested.

### Tick 4, 2026-12-06 18:28 AEST, implementation approval and baseline start

The user explicitly asked to use the implementation goal prompt and start. Created the local `perf/viewport-performance` branch from the reviewed plan at `af900f6`. The application control is still `b80c47e`. Package A uses the synthetic `Wide Castle` substitute and private scratch services; actual Stonehill access and local merge, publication and deployment remain separate approvals. The initial package scope is in [A's brief](briefs/A-baseline.md).

### Tick 5, 2026-12-06, baseline profile

`Wide Castle` reproduced two distinct baseline problems: the second index page waited 11.96 seconds, and neither distant landmark appeared in the Fit readback despite complete scene readiness. The [baseline record](runs/2026-12-06-wide-castle-baseline.md) contains cold and warm measurements, separate heap and geometry counters, a known-air-only section and a zero-terrain scope-switch control. No production application behavior changed. The signed scope checkpoint timed out on GPG; work is saved on the feature branch pending an unlocked signing key.

### Tick 6, 2026-12-06, two-tab control measured

The fixed replay completed 477 of 480 offered write ticks across four writers, with 1,909 successful writes and no read throttles across the two tabs. The baseline paused 17.34 seconds between its first two index pages while near writes continued. Targeted checks passed (15 frontend, 10 backend). Package A's comparison inputs and results are recorded locally; the signed checkpoint is pending. Package B should compare index fairness, immediate watch and batch size separately against this baseline before integrating a scheduler change.

### Tick 7, 2026-12-06 19:05 AEST, signed baseline and first scheduling candidate

On the user's signing retry, verified scope commit `3fbb5e7` and baseline commit `626f208`. Package A is available as a signed local control. The first B candidate separates index progress, nearby and distant bodies, and rate-limit cooldowns while keeping the original four-section batch and watch cadence. Compare its isolated profile and two-tab replay before combining it with any other optimization.

### Tick 8, 2026-12-06 19:13 AEST, first scheduler comparison

The [index scheduling candidate](runs/2026-12-06-index-scheduling.md) advanced the next page during uploads from 17.34 to 2.05 seconds in individual two-tab replays. The later page's landmark did not draw sooner, and nearby readiness regressed in the short profile. Both sentinels still drew during the replay and no read was throttled. Keep G2 open and carry this isolated candidate forward for comparison with bounded larger body batches and immediate watches.

### Tick 9, 2026-12-06, first local merge and independent trials

At the user's request, `main` was fast-forwarded locally to signed `1a33627`.
The eight-section JSON trial improved isolated loading on Wide Castle and
Dense Castle. Startup long tasks occurred before the app received the first
section-body response, and the larger batch has not passed the two-tab gate.
The opt-in native WebGPU prototype on `perf/viewport-webgpu` was slower than
WebGL 2 in the measured scenarios; signing timed out and the prototype is not
on `main`. The [updated plan](2026-12-06-viewport-performance-next-steps.md)
records the next loading, startup, visibility, packing, and renderer checks.

### Tick 10, 2026-12-06, loading, Fit, packed residency and GPU trials

The archived eight-section candidate advanced the late-page draw from 14.49
to 9.32 seconds in one paired two-tab replay. Immediate first-watch replies
did not establish a standalone improvement. The scope-revocation replay
left no visible or pickable terrain after delivery of the held old response.
A source-mapped Dense Castle profile attributes pre-body tasks to WebGL
context setup and a synchronous shader program query. The legacy snapshot
and both injected `Retry-After` lane controls passed in the browser. The
integrated two-tab run had no read throttles or unresolved edits; it used a
different Chromium launch mode from the archived pair.

The working branch renders Fit landmarks in both projections, retains
progressive data in exact palettes, and sends compact cells to the worker.
Fit preserves the last local watch, with overview terminal edits drawing in
0.61–1.16 seconds across two replays. Their frame-tail measurements disagreed.
One matched native pair reduced settled main JS heap by 26% off and 30% with
the filter, but backing storage limits the combined improvement to 13% and 4%.
Native WebGL 2 shadow reuse removed idle shadow draws, including with the
filter; both variants remained refresh-limited. Exact index compaction keeps
32-bit indices for dense sections that need them. See the
[frontend measurements](../../../../frontend-performance.md) for the
counts, timings and limitations. Signing failed in GPG pinentry; the feature
changes remain on the local branch. Stonehill measurement and the full
promotion gates remain open.
