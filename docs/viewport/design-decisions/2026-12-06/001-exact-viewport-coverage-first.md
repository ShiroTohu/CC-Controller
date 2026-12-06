# Keep the whole mapped viewport visible while reducing what it retains

**Status: proposed, 2026-12-06.** The user asked for research and a plan. The whole mapped world, a continuous 3D viewport, and the see-through filter are requirements. This recommendation does not authorize implementation or release. [Research reconciliation](../../planning/viewport-performance/research/04-reconciliation.md) · [Spec](../../../specs/viewport/2026-12-06-001-viewport-performance.md).

## Why this order

First make the existing terrain arrive faster. In the earlier synthetic comparison (one 75-section load each), prompt watch replies and larger batches reduced near readiness from 7.33 s to 3.01 s. Confirm that these changes also help distant coverage under load before taking them further.

Then store exact terrain more compactly and keep detailed working data bounded. The new 99-section fixture confirms that per-cell data and mesh costs can move independently: selecting one block type nearly doubled live worker-output buffers in the quiet-gated run, while the exact packing probe found a large reduction in synthetic section bytes. Neither result measures Stonehill's reported ~3 GB. Capture Stonehill, or a clearly named substitute, before deciding whether to focus on cells, picking data, or mesh layout.

Keep exact geometry for the first candidate. One coarse wall test filled 15 of 23 sampled openings, and an exterior shell would miss faces exposed by the see-through filter. Test simpler distant textures on the same surfaces first. Try geometry LOD only if exact coverage remains over budget and it can preserve openings, picking, visibility and filter results. Test disk caching for repeat loads and WebGPU for frame time independently, each against its own control.

## What is in and out

In scope: testing faster background loading, a compact exact coverage layer, scoped exact detail and filtering, then bounded opt-in experiments for mesh layout, texture sampling, warm caching and renderer changes when measurements justify them. Out of scope: requiring visits for visibility, treating unknown cells as air, removing the filter, committing to WebGPU, writing real terrain to local storage without approval, or publishing/deploying as part of planning.

## Trade-offs and prior art

Borrow whole-scene readiness, bounded work and replacement-before-eviction from [Distant Horizons and Cesium](../../planning/viewport-performance/research/00-prior-art.md). Unlike their coarse-first terrain, exact shapes precede coarser meshes here because visibility includes interior filter matches, narrow openings and exact tool results. The compact base still grows with mapped extent. A separate ceiling on detailed work and per-section bytes makes that growth visible rather than promising constant whole-map RAM. Keeping old renderable coverage during replacement spends temporary memory, which counts against the measured peak.

## What the research corrected

1. **Round one:** Nearby scheduling explains one loading problem. Broader residency, filter-related mesh growth, tiny texture sampling and camera-visible work are different costs. Headless WebGL cadence and software fallback establish no native WebGPU gain.
2. **Reconciliation:** Raw versus gzip winners can disagree. The lossy occupancy probe failed geometry parity. A storage-only IndexedDB round-trip did not establish a warm app gain, and a stable persistent cache needs stronger revision/content identity than current reads provide.

## Technical notes

Keep the existing authenticated section discovery contract and WebGL 2 as experimental controls. Compare fresh authenticated scoped revisions and exact cell state, including separate observed/manual properties, air and unknown. Do not publish newer filter or world readiness until it matches the current scope and rendering configuration. See [reconciliation §§1–5](../../planning/viewport-performance/research/04-reconciliation.md#1-coverage-and-fidelity) for supporting measurements and open gates.
