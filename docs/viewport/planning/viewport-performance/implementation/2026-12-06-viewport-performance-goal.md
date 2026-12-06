# Goal-loop prompt for the viewport-performance build

**Status: proposed handoff, 2026-12-06.** Copy this prompt to start only after approving the scope.

```text
Implement only the viewport-performance work I explicitly approve. Start by reading docs/viewport/planning/viewport-performance/implementation/2026-12-06-viewport-performance-progress.md and recording the approved scope and time. Quoting or preparing this prompt is not approval.

Use the approved checkout for CC Controller (plan §5.1), the plan in the same implementation folder and docs/specs/viewport/2026-12-06-001-viewport-performance.md. The goal is plan §8: automatic continuous whole-map visibility including actual Fit/zoom-out, correct whole-map filtering and exact tools, faster loading and lower retained memory with measured frame stalls. Show which gates pass. Use Stonehill as the reference only with authorized access; publish aggregate local results or name the synthetic substitute and its limits.

Follow §5.7 each tick. Read plan §§2, 3, 5, 6 and the live brief. Work sequentially unless additional delegation is approved. Start with A (frozen baselines, controls and metric instrumentation); then B (load and refresh), C (wide view) and D (exact data and bounded detail). Where the experiments justify it, assess only authorized E candidates by their separate gates; WebGPU, disk, and lossy geometry are not required. Use the original and preceding control for every comparison. Run G1 before promoting performance results. Keep server/private-data access, isolated services, heavy checks, integration and signing with the lead.

Work on the signed local feature branch in plan §2. Verify every package on the applicable ladder in §5.3 and do the integrated review in §5.5 before reporting completion. Append evidence, failures, revised rulings and pending approvals to the ledger. Run the project checks in §5.4. A synthetic or software run does not close a Stonehill or hardware gate. Do not claim fewer stalls when the paired stall metric missed or was not measured. Stop at approval gates for access, persistence, fidelity or delivery.

Never: violate plan §5.7's never-list; expose private data; mutate or load-test a shared controller; deploy, publish, push, or merge without approval; bypass signed commits; create worktrees without approval; discard user changes; broad-stage; promote a fallback as WebGPU; or weaken continuous visibility, selection, scope or known-air semantics to meet a benchmark. Keep proceeding only on approved work. Report the remaining open gates explicitly.
```
