# Viewport performance: implementation record

**Status: opened 2026-12-06.** Working record for the [decision](../../../design-decisions/2026-12-06/001-exact-viewport-coverage-first.md) and [specification](../../../../specs/viewport/2026-12-06-001-viewport-performance.md). No application build work has started.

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

Explicit sign-off to implement; separate scope for private Stonehill data or persistent terrain; native adapter and benchmark parity; Stonehill visual sign-off for lossy geometry; authorization to merge or deploy. See plan §9. Actual rollout is not part of research.

## Status

| Item | State |
| --- | --- |
| Research pack and reproducible controls | Written; Stonehill attribution and native renderer tag remain open. |
| Decision and spec | Proposed; independent review recorded. |
| Implementation plan | Proposed; independent review closed with no substantive findings. |
| A–E | Await implementation approval. |

## Related

[Reconciliation](../research/04-reconciliation.md) · [Running frontend performance notes](../../../../frontend-performance.md).

## Pending, 2026-12-06

Approve build scope before changing application behavior. If no Stonehill snapshot is available, record the synthetic corpus and which gates stay open.
