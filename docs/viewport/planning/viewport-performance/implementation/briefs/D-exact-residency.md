/home/shirotohu/Documents/Programming/CC-Controller-terrain-repair-integration

# D: Compact exact terrain and preserve the full view and tools

Read [shared instructions](_shared-phase-1.md) first. **Owns:** exact tracked allowlist recorded from the [caller inventory](../../research/02-compact-representations.md#22-exactness-auth-and-caller-migration) and B/C handoff. It includes `blockStore.ts`, `worldState.ts`, `Map.tsx`, `Block.tsx`, and the specific loader, query, lighting, array, filter and consumer files required by the measured candidate. **Reads:** A–C, [02](../../research/02-compact-representations.md) and [build sweep](../notes/01-code-and-limits.md). **Block:** D; one integrated owner for coupled interfaces.

1. Generate the actual consumer inventory from the control and agree the allowlist. Compare candidate layouts with exact boundary, air, state and scope tests.
2. Migrate normal callers and drop redundant resident object publications. Track distinct compact/expanded data budgets and bound worker/cache buffers while preserving coverage.
3. Prove all lookups, counts, occurrences, fade transition, geometry and authorization with unchanged tools. Measure retained bytes and stalls off/on against both controls. Escalate if exact compaction does not meet its budget.

**Acceptance/Ladder:** L0–L2, exact caller and filter-transition slices of G1 with G2 no regression and G3 measurement. Run `block-store.test.mjs`, `world-state.test.mjs`, `block-type-filter.test.mjs`, `block-editor.test.mjs`, `block-picking.test.mjs`, `manual-view.test.mjs`, `terrain-meshing.test.mjs`, `viewport-statistics.test.mjs`, `routes.test.mjs`, `mining-chunks.test.mjs` and `mining-viewport.test.mjs`, plus boundary-filter browser proof. **Done/Never:** [shared](_shared-phase-1.md).
