# Viewport performance: staged implementation plan

**Status: implementation authorized 2026-12-06 18:28 AEST; package A started on `perf/viewport-performance`.** The plan was independently reviewed in two rounds. [Decision](../../../design-decisions/2026-12-06/001-exact-viewport-coverage-first.md) · [Spec](../../../../specs/viewport/2026-12-06-001-viewport-performance.md) · [Research](../research/04-reconciliation.md) · [Independent review record](notes/review-record.md).

**Read in this order:** §2, §3, §5, §6, then the [goal prompt](2026-12-06-viewport-performance-goal.md) and [ledger](2026-12-06-viewport-performance-progress.md).

The [plan from the latest experiments](2026-12-06-viewport-performance-next-steps.md) summarizes the subsequent decisions and current next steps without changing the gates below.

## 1. What this is

Reduce load time, long frame stalls and retained terrain memory while the entire mapped dimension fills automatically and remains visible through updates and detail changes. The 75-section prototype found a pacing win (7.33 to 3.01 s nearby, n = 1 signed-in reload each). The larger app fixture and the encoded-byte probe separated object/mesh and transfer costs; the reported Stonehill memory figure remains unclassified. These are the reasons to stage comparisons instead of switching renderers or storage on one broad change.

The technique follows [prior art](../research/00-prior-art.md) on coverage readiness and bounded work. Start with exact shapes and filter-aware coverage because coarse occupancy lost openings and exterior meshes lose interior matches. This is a justified difference from coarse-first terrain; change that only through spec G4.

## 2. What is fixed before we start

All rulings proposed on 2026-12-06 after the research reconciliation. Record changes in the ledger and get approval for scope changes.

1. **Delivery:** one signed local feature branch, `perf/viewport-performance`, targeting local `main`; zero PRs or deployments in this plan. Base it on an approved commit containing the reviewed plan. Verify incremental commits and the integrated diff. Do not merge without authorization. If a candidate needs a production compatibility soak, propose its own release path later; there is no assumed production dependency or stacked PR.
2. **Coverage and protocol first:** A instruments, B compares request scheduling and keeps JSON/legacy behavior, C proves actual range and continuous visibility. Preserve unattended discovery and revision progress independently of watch movement. No automatic increase to shared rates. [Reconciliation §2](../research/04-reconciliation.md#2-loading-and-memory).
3. **Exact storage and accurate tools:** Compare lossless layouts and exact mesh/pick narrowing against an instrumented baseline; choose order within D from allocation evidence. Keep exact shapes, scoped data semantics and all map callers. If compactness needs a high-detail cache, cap its bytes and release expanded representations; retain exact renderable coverage. [Reconciliation §§1,3](../research/04-reconciliation.md#1-coverage-and-fidelity).
4. **Isolate other variables:** Treat packed transport versus compressed JSON, far texture sampling, geometry LOD, persistent caching and WebGPU as independent experiments. Mesh or texture experiments may address the stall gate on the existing renderer; persistence, lossy geometry and native WebGPU each require their own spec preconditions. They are not prerequisites for local integration of a core improvement that passes its stated gates. [Technique review](00-technique-review.md).
5. **Promote on measured gates:** Freeze workload, proposed thresholds and hardware/corpus labels before scoring. Use original and incremental controls. Require correctness first. If a metric misses or a result cannot be measured, do not silently promote that claim; record what may be delivered independently and what stays open. [Spec §6](../../../../specs/viewport/2026-12-06-001-viewport-performance.md#6-build-and-acceptance-gates).

## 3. The shape

### 3.1 Package template

Inventory the exact file scope; preserve current behavior in the baseline; make one attributable change; run the assigned ladder gates and negative controls; record measured outcomes, failures and remaining limits; integrate only after review.

### 3.2 Exceptions

A changes proof instrumentation rather than product behavior. E evaluates independently gated candidates in scratch first. It produces evidence and a stop/go recommendation for each candidate it actually runs. A result that needs an unsupported adapter, unapproved persistence or unknown architectural fidelity does not become a production implementation.

### 3.3 Release order

| Sequence | Contents | Owner |
| --- | --- | --- |
| A | Baseline, fixture extensions and metric definitions | Lead |
| B → C | Fair load and live revisions, then actual whole-map view | One owner per package |
| D | Exact resident sections and callers | One integrated owner |
| E, conditional | Scratch comparisons or explicit delivery addendum | Lead, then one owner per approved candidate |

Do not reuse a package letter or edit another package's files without a recorded handoff. Source overlaps in sequential packages are deliberate; owner and acceptance transfer at integration.

### 3.4 The code that changes

See [ownership sweep](notes/01-code-and-limits.md) and §6. Leader records the exact tracked-path allowlist in each live brief before work. No schema migration, new service, or dual renderer product wiring is part of A–D. A proof-only toggle may live in an isolated fixture instead of accumulating user-facing settings.

### 3.5 The harness

Extend [the local harness](01-local-test-harness.md); private PostgreSQL and browser plus deterministic controls are the minimum integration path. Fix the offered load, terminal revisions, camera, assets and all three readiness milestones. L2 captures a frozen authorized Stonehill data set or the explicitly named `Wide Castle` substitute, with scoped authorization and limit notes.

### 3.6 The proof script

First reproduce `scripts/viewport/probe-browser.sh` and the deterministic representation probe. A freezes a common external runner and manifest for original application source `b80c47e`, the immediate accepted control and the candidate; keep the measurement semantics fixed even if a compatibility adapter is needed. Separate whole-map renderable time from the Fit pixel checkpoint. Keep the original wide-scene clipping as a presentation failure, not a timing delta. Use G2 sentinels at positions observable in the unchanged B view without prior visits and separate them from the out-of-range G1 landmarks. Verify backend, viewport and run-level deltas. The private-socket seed and loopback services only handle fixtures or approved isolated copies. Export redacted summaries only. Existing scripts do not implement candidate scoring yet.

## 4. Constraints the build works under

- Browser and packaged Electron paths use Three.js 0.181.1/R3F 9.4.0. Keep primary WebGL 2 as the control. The backend normal app path uses PostgreSQL; use in-memory SQLite only for supported deterministic tests.
- One heavy build/browser measurement at a time. Do not turn unsupported/failed device results into normal baseline lines. Keep signed local Git workflow; if signing fails, ask for the key to be unlocked.
- Use existing application interfaces, types, and tests. Keep authorized map scope and human-readable code. Benchmark real render, network and worker paths at L1/L2, not a mock substituting for a gate.

## 5. How the job runs

### 5.1 Execution mode and concurrency

Start from the approved checkout at `/home/shirotohu/Documents/Programming/CC-Controller-terrain-repair-integration` or the authorized successor checkout and record its absolute path. Work sequentially by default, one active package and one hardware/browser performance run at a time. If delegation is authorized, each owner gets an exact brief and review is independent where available; lead retains corpus access, heavy verification, integration and signing. Do not create additional worktrees without approval.

### 5.2 One package's life

1. Freeze its scoped brief and control revision when dependencies pass. Verify the original equivalent behavior before editing.
2. Build only the assigned change and prove the relevant failure with a negative control. Change one performance variable at a time. Keep fixes in scoped, incremental signed commits.
3. Review for regressions and hidden coupling. Apply substantiated findings and rerun targeted checks until only nits remain, or stop promotion at a blocker.
4. Lead verifies §5.4 and the applicable gates, integrates into the job branch, and appends results and any issues to the ledger.

### 5.3 Verification ladder

1. **L0:** Relevant existing tests plus targeted gap checks for new behavior. Run codec/representation equivalence if touching exact storage or attributes. Check dirty files and probable regressions.
2. **L1:** Isolated real app with private PostgreSQL and browser. Run relevant G1/G2 negative controls, including compatibility and the normal application entry point.
3. **L2:** At least six paired alternating-order runs with the frozen full fixture: assess the gate for this package and no-regression gates, including sustained writes and coverage. An authorized asset/data capture is not a default permission. Label synthetic-only evidence.
4. **L3:** For any selected optional feature apply G4/G5 on intended target contexts, then integrated local review. A brief may add rungs but cannot remove applicable ones.

### 5.4 Lead gates on integration

1. Run `git diff --check <base>...HEAD` for the committed package and `git diff --check` for unstaged changes. Verify each authorized commit with `git verify-commit <commit>` and only expected paths with `git diff --name-only <base>...HEAD`.
2. Run `npm --prefix frontend run typecheck` when frontend code changes, the brief's named modules, and the two [backend test modules](01-local-test-harness.md#commands) when transport/scope changes. Final builds and the full suite are in §5.5.
3. Run the applicable browser proof, compare to immediate and original controls, record revisions, positive/negative results and notices about unmeasured categories. The lead can integrate a package after its own G1 slice and respective performance or no-regression proof pass. Record other results as candidate evidence. No whole-viewport result or local delivery is accepted before full integrated G1 and the applicable performance gates.

### 5.5 Final integrated review

After the final authorized package is integrated, run `node --experimental-strip-types --test tests/frontend/*.test.mjs`, both isolated backend modules, `npm --prefix frontend run build` for Electron assets and the production web build in the isolated browser proof. Rerun **all G1** cases on the integrated branch, then compare G2/G3 and any promoted experiment against both controls. If a target or build is unavailable, mark that gate pending. Inspect `git diff --check <approved-app-base>...HEAD`, `git diff --numstat <approved-app-base>...HEAD` and any uncommitted delivery scope. Keep coupled render/store/API behavior together; split sections only as needed for review. Record target and reviewer independence in [review record](notes/review-record.md). Run distinct review and verification rounds, capped at three for final code review. Close when no substantive blocker remains. Rehearse fallback and rollback locally as applicable. Review does not authorize a merge or rollout.

### 5.6 Ledger

Append approved scope, package and run status, revised rulings and remaining gates to the [ledger](2026-12-06-viewport-performance-progress.md) after each close or meaningful tick. Keep original entries unchanged. Commit by explicit pathspec when authorized.

### 5.7 Goal tick

1. Read the ledger, latest approval and spec scope.
2. Read §§2, 3, 5 and 6 and the live brief.
3. Reconcile recorded state with the checkout; confirm exact paths, dependencies, resources and control.
4. Take one §5.2 step for the live package or review; work only within approval.
5. Record changed assumptions and evidence, including failures and units; triage contradictions using the evidence standard.
6. Escalate blocked approvals or missing access. Keep progressing on parts that do not depend on them.
7. Apply the relevant ladder and integration gates; run §5.5 when the last authorized package is integrated.
8. Append ledger notes and sign explicit pathspec commits when authorized. Do not bypass GPG.
9. Give a short update with the result, pending evidence and any actual decision needed; stop before implementation or delivery steps outside approval.

**Never:** Expose private rows, screenshots with identifiers, credentials or sensitive logs; read private data or write shared state without the applicable authorization; point a mutation or load probe at a real controller; deploy, push or merge without approval; change production settings as an experiment; edit outside the assigned paths; broad-stage, stash, discard or overwrite user changes; exceed the verified concurrency; declare Stonehill, hardware, timing or rollback gates met without matching evidence.

## 6. Phases and packages

Once A's baseline is reviewed, close each sequential package before the next starts. A measured stop keeps the last accepted implementation as the control and records any unmet performance gate. C can start after B only if the validated scope epoch and discovery-status contracts are available even when the speedup is rejected. D can start after C only with an agreed exact bounds/visibility contract and A's attribution runner. If that contract is unresolved, D can do independent codec/heap experiments only; integrated visibility and application delivery stay blocked. E may investigate a measured stop using the relevant stable baseline without treating the rejected candidate as accepted. Experiments for the same feature gate run one at a time.

| Closeout | G1 slice required for integration | Handoff required by the next package |
| --- | --- | --- |
| A | Baseline positive/negative controls; known original failures are recorded | One portable runner and frozen scoring manifest; no conflation of worker readiness and actual presentation. |
| B | Transport and scope, including same-ID invalidation, deletion, distant publication, no new holes | `scopeEpoch` and discovery completion/known extent semantics for C/D; names are illustrative. Prove usable outputs even if no pacing candidate passes G2. |
| C | Wide-view, early Fit and near-view preservation | Exact bounds/navigation contract and projection/fog checkpoints for D. |
| D | Exact callers, boundary coverage and filter transitions under writes | Retention, presentation and stall attribution for E or integrated gate. |
| Final | Every G1 case together, after all accepted packages | Required for whole-viewport acceptance or local delivery. |

| Wave / package | Owns in scope | Reads | Required evidence |
| --- | --- | --- | --- |
| 0 / A, measure | `scripts/viewport/` proof scripts and the future fixture manifest; `implementation/runs/` summaries via lead | Research 01–03; current code and tests | G0 and L0/L1 floor. Record all L2 prerequisites and which are available before declaring G2/G3 runnable. |
| 1 / B, load and refresh | `backend/app/websockets/client.py`, section API/schema only if required, `terrainChunks.ts`, `useWorldStream.ts`, minimum `App.tsx`, `Map.tsx`, `Block.tsx` and `terrainMesher.ts` changes for scope invalidation, readiness/status and distant publication, and relevant tests | A, spec §5.1 and G1–G2, research 01 and 04 | Immediate watch and batch A/B, per-lane service/quotas, late page and old queue sentinels, stale scope/deletion and real/legacy paths. Score unchanged projection and view. Do not take C's camera or D's representation changes into B. |
| 1 / C, fit and visibility | `Map.tsx`, `cameraNavigation.ts`, `ViewportOrientation.tsx`, `WorldGrid.tsx`, relevant lighting/fog helper and camera tests | A/B; spec G1 | Wide fixture with visible distant landmarks in both projections and supported settings, early Fit and no revisits, no near-mode regression. |
| 2 / D, compact storage and exact tools | `blockStore.ts`, `worldState.ts`, the B/C handoff interfaces, `Block.tsx`, terrain mesh/lighting files, picking/statistics/filter/occurrence and identified map callers/tests | A/B/C; research 02 caller sweep; G1/G3 | Exact differential round trips and all caller parity; profile main/worker objects, typed arrays and mesh/pick bytes with the high-detail cap. Check filter progress and full-world readiness across edits and movements. |
| 3 / E, independent experiments | Authorized scratch `scripts/viewport/` probes and redacted run logs. Production paths require a new exact allowlist and approved promotion | Stable applicable proof or documented A–D stop and the measured remaining bottleneck | Prioritize exact mesh or distant texture if stalled. Packed wire stays scratch unless an approved addendum predefines matched compressed JSON, incremental load/byte/CPU benefit and G1/G2 compatibility. Pursue lossy geometry, disk or native WebGPU only behind relevant G4/G5 preconditions. Record selected and omitted trials. |

## 7. Brief template

Start with the absolute working directory. Include Package, exact Owns and reserved outputs, completed Reads, current caller inventory if applicable, the §3.1 template, §2 rulings, §5.3 ladder, reference and proof paths, §5.7 never-list, and Done. The shared brief carries these common rules. Each Done report gives test commands, result counts and limits, run IDs, signed commit IDs if authorized, declined findings with evidence, and unresolved ownership or release gates.

## 8. When the job is done

1. G1 shows complete dimension fill and real view coverage without visits in all required cases, no unauthorized/stale data, scoped filter/pick/edit parity and bounded replacement progress.
2. G2 meets the paired 20% near and 15% whole-map targets with no specified responsiveness regression, all fairness and throttle controls, and compatibility preserved.
3. G3 meets the paired 20% retained-memory target in both filter settings and the expanded/detail caps, with a reported frame-tail and >50 ms stall outcome. Report the stall goal met only when the applicable improvement criterion passes; if reduced loading and RAM are independently verified, say which part can be delivered and which stall research remains.
4. No cache, lossy LOD or WebGPU is promoted without applicable G4/G5 and reserved approvals. Report results and unsupported conditions even when they do not lead to product code.
5. The integrated review and applicable ladder are recorded, with no unresolved release blocker and a signed local result if authorized. A local result is distinct from permission to merge or deploy.

## 9. Reserved approvals and exclusions

The user authorized implementation via the goal prompt on 2026-12-06 at 18:28 AEST. Real Stonehill data capture or a supplied sanitized snapshot requires separate authorization; without it, run only the named synthetic corpus and leave real-world gates open. Private disk persistence needs permission. Lossy geometry needs Stonehill visual sign-off. Native hardware or packaged Electron use needs a suitable authorized target; do not change machine GPU configuration to make the probe pass. Publication, local merge and deployment require separate authorization. No backend migration, schema/storage redesign unrelated to viewport data, or blanket renderer dependency upgrade is included.

## Related

[Working record](README.md) · [Local proving harness](01-local-test-harness.md) · [Spec](../../../../specs/viewport/2026-12-06-001-viewport-performance.md)
