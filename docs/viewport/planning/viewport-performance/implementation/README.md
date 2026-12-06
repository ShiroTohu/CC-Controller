# Viewport performance: implementation record

**Status: baseline complete, first loading change on local `main`.** Working record for the [decision](../../../design-decisions/2026-12-06/001-exact-viewport-coverage-first.md) and [specification](../../../../specs/viewport/2026-12-06-001-viewport-performance.md). See the [current plan](2026-12-06-viewport-performance-next-steps.md) for the latest experiments and implementation order.

## The files

| Read | Purpose |
| --- | --- |
| [Technique review](00-technique-review.md) and [local proof](01-local-test-harness.md) | What the measurements support and where tests detect regressions. |
| [Build sweep](notes/01-code-and-limits.md) and [plan](2026-12-06-viewport-performance.md) | A–E ownership, dependencies, thresholds and handoff. |
| [Goal prompt](2026-12-06-viewport-performance-goal.md), [resume](goal-prompt-resume.md) and [progress ledger](2026-12-06-viewport-performance-progress.md) | Authorized implementation handoff and append-only status. |
| [Reviews](notes/review-record.md), [briefs](briefs/_shared-phase-1.md), [run records](runs/README.md) | Independent review history, task details and reproducible outcome records. |

## Rulings carried in

Automatic whole-map coverage, exact filtering and recognizable shapes are user requirements. The planning lead recommends signed local delivery, fair discovery first, exact compact data second, and only measured/authorized optional experiments afterward. Relative performance thresholds are proposals; see the numbered plan rulings and the spec gates. Rulings were challenged during independent review.

## The ladder

| Rung | Environment | Proves | Exit |
| --- | --- | --- | --- |
| L0 | Existing frontend tests and isolated SQLite API tests | State, codec, visibility and scheduling semantics | Relevant tests pass, negative controls fail for the intended reason. |
| L1 | Real app, private PostgreSQL and Chromium | End-to-end auth/transport/render/controls, proxy performance | Redacted fixture/trace, G1 correctness, scheduler controls for B. |
| L2 | Authorized frozen Stonehill or named larger substitute | Matched timings, memory/stall behavior and allowed fidelity claim | G0 manifest and applicable G2/G3 gates; Stonehill clauses stay open for substitute runs. |
| L3 | Target local release context, native devices for optional renderer | Integrated compatibility, parity and approved promotion | Applicable G4/G5, final integrated review, authorized local delivery. |

Wave 0/A establishes L0–L2. Wave 1/B passes L0–L2 and C proves range/visibility at L1–L2. Wave 2/D proves exact residency through L0–L2. Wave 3/E uses L0–L3 selectively for justified experiments; L3 external claims stay open where authorization or devices are missing.

## Pending approvals and gates

Separate scope for private Stonehill data or persistent terrain; native renderer parity and performance; Stonehill visual sign-off for lossy geometry; authorization for future merges or deployments. See plan §9.

## Status

| Item | State |
| --- | --- |
| Research pack and reproducible controls | Written; Stonehill memory attribution remains open. |
| Decision, spec and implementation plan | Reviewed; implementation authorized. |
| A | Signed baseline available. |
| B | First scheduler change merged locally; larger batches, startup attribution, and the integrated loading gate remain open. |
| C–E | Visibility and exact residency remain open; the native WebGPU trial did not beat the baseline. |

## Related

[Reconciliation](../research/04-reconciliation.md) · [Running frontend performance notes](../../../../frontend-performance.md).
