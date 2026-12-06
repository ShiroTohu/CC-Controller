/home/shirotohu/Documents/Programming/CC-Controller-terrain-repair-integration

# E: Run only the justified candidate comparisons

Read [shared instructions](_shared-phase-1.md) first. **Owns:** authorized scratch probes and redacted notes; no production paths without a promotion decision and allowlist. **Reads:** applicable A–D results or documented stops and [technique review](../00-technique-review.md), [renderer parity](../../research/03-webgpu.md) where relevant. **Block:** E; test one hypothesis at a time.

1. Choose an evidence-backed bottleneck: transfer, exact mesh/texture work, repeat-load cost or renderer work. Freeze comparator and test only the corresponding knob.
2. For persistent cache, prove authorization/version/body identity and measure real warm/cold. For geometry, prove Stonehill parity and filter. For WebGPU, verify native support and render bottleneck before a port; full parity before timing.
3. Report applicable acceptance results, unsupported legs, and promote/stop recommendation without changing production defaults.

**Acceptance/Ladder:** relevant L0–L3 and G4/G5; independent of core acceptance. For mesh/texture start with `terrain-meshing.test.mjs`, `terrain-textures.test.mjs`, `block-picking.test.mjs`, and `viewport-appearance.test.mjs`. For disk run scope/state controls, and for WebGPU run the renderer probe and clip-space cases before the paired harness. Packed transport stays scratch unless an approved addendum sets incremental benefit versus matched compressed JSON and passes applicable G1/G2 compatibility and loading. **Done/Never:** [shared](_shared-phase-1.md).
