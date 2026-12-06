# Exact coverage and fair scheduling should be tested first

**Status: opinion with a new browser rerun and baseline regression checks, 2026-12-06.** [Evidence standard](../evidence-standard.md) · [Research decision](../research/04-reconciliation.md).

## The short answer

Yes: keep exact geometry initially, make discovery and scheduling fair, then compare exact resident storage while migrating callers. The technique follows [Distant Horizons and Cesium](../research/00-prior-art.md#3-comparable-large-world-renderers) for bounded work and readiness-before-swap. Their coarse representation is not the default here because a coarse fixture filled openings and the filter exposes interior faces. Mesh width, textures, disk and renderer changes target different costs.

## What was measured, and how

| Verification since the first pack | Label and implication |
| --- | --- |
| The final terminal-marker run rechecked one isolated 99-section real-app world; all four final edits reached worker results in each of three 48-write bursts, and the filtered fit sampled all 50,688 cells in the viewport footer. | **MEASURED**, [01 browser evidence](../research/01-browser-retention.md#browser-and-indexeddb-observations). The sample is not per-pixel parity, telemetry replay or a clipping control. |
| In the same run, live worker output was 1.51 MiB off and 2.94 MiB on after GC; requested GL buffers were 0.61 and 1.66 MiB. | **MEASURED**, one ordered off/on comparison. Score resident data and filtered meshes separately. |
| 275 frontend cases (including the 83 targeted checks), 10 in-memory SQLite API/WebSocket tests, and frontend TypeScript checks passed. | **MEASURED**, [proof commands](01-local-test-harness.md#commands). Preserve those outcomes. SQLite complements private PostgreSQL/browser testing. |

## The alternatives, and why each starts where it does

| Candidate | When it wins | Ruling for delivery |
| --- | --- | --- |
| Existing JSON with fair watch/batch pacing | Polling and pacing dominate | First local A/B. Protect whole-map service and quotas. |
| Exact packed sections | Objects and lookup duplication dominate | Compare dense and sparse layouts by retained bytes and lookup/update CPU. Keep whole-section JSON and exact geometry as controls. |
| Exact narrower mesh buffers or compact picks | Geometry or picking dominates | Optimize exact output first. Keep held-over-update and dependency rules. |
| Far texture sampling at fixed geometry | Fragment cost or aliasing dominates | Measure independently. A second atlas can add memory. |
| Protected lossy geometry | Exact coverage exceeds budget and the candidate preserves landmarks, interiors and picks | Conditional only. Exterior shell or heightfield alone fails the filter and geometry tests. |
| IndexedDB | Valid hits avoid meaningful repeated load | Conditional on privacy, revision identity and matched warm-load benefit. Raw bytes and single transactions are insufficient. |
| Native WebGPU | A verified renderer bottleneck and target devices with native support | Preflight, then independently prove parity and benefit before considering delivery. |

## What I would change and what I would not

**Keep:** scoped section discovery, greedy geometry, exact editable cells, compatible meshes during replacement, and WebGL 2 as the constant for core comparisons. **Add:** separate settle and burst clocks, explicit range and filter-transition checks, layer attribution and per-lane budgets. **Avoid:** persistent private data, mandatory binary HTTP, geometry LOD or a renderer migration by default.

## What stays UNMEASURED

Stonehill's memory composition and geometry parity, actual multi-turtle pressure, net compact resident savings, validated disk-cache wins and native WebGPU gains remain open.
