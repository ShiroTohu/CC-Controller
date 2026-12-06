/home/shirotohu/Documents/Programming/CC-Controller-terrain-repair-integration

# C: Make complete terrain visible in the existing view

Read [shared instructions](_shared-phase-1.md) first. **Owns:** `frontend/src/renderer/src/components/{Map,ViewportOrientation,WorldGrid,ViewportLighting}.tsx`, `frontend/src/renderer/src/lib/cameraNavigation.ts`, and approved camera/visibility test paths. **Reads:** A and B, [04 §1](../../research/04-reconciliation.md#1-coverage-and-fidelity). **Block:** C; hand the exact bounds and view contract to D.

1. Reproduce wide-landmark visibility failure while the map inventory is ready.
2. Correct the minimum clipping, zoom or fog limit necessary, preserving supported near-mode settings. Implement early Fit and full Fit as specified.
3. Verify both projections, near and far paths, no visit prerequisite and no disappearing coverage across updates.

**Acceptance/Ladder:** L0–L2, wide-view/early-Fit slice of G1 and no loading/frame regression beyond the spec ceilings. Run `camera-navigation.test.mjs`, `camera-focus.test.mjs`, `viewport-visibility.test.mjs`, `viewport-appearance.test.mjs` and `viewport-statistics.test.mjs` plus landmark browser proof. D owns the filter-transition gate. **Done/Never:** [shared](_shared-phase-1.md).
