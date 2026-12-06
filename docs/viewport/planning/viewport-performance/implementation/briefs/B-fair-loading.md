/home/shirotohu/Documents/Programming/CC-Controller-terrain-repair-integration

# B: Improve normal loading and unattended revision progress

Read [shared instructions](_shared-phase-1.md) first. **Owns:** `backend/app/websockets/client.py`, `backend/app/api/v1/endpoints/blocks.py` and `backend/app/schemas/terrain.py` only as necessary, `frontend/src/renderer/src/lib/{terrainChunks,terrainMesher}.ts`, `frontend/src/renderer/src/hooks/useWorldStream.ts`, and `frontend/src/renderer/src/{App.tsx,components/Map.tsx,components/Block.tsx}` as needed for scope, readiness and mesh publication, plus approved transport checks. **Reads:** A's control, [01](../../research/01-browser-retention.md), [04 §2](../../research/04-reconciliation.md#2-loading-and-memory). **Block:** B; hand off source ownership to C/D after integration.

1. Compare immediate watch, bounded batching, and the combination using distinct local candidates.
2. Prove no starvation of index, distant reads or mesh publication under near work or throttle. Validate stale-result and authorized stream behavior.
3. Hand off an explicit visibility epoch and an authoritative discovery-completion/known-extent status. Do not reuse WebSocket readiness as the completion signal. Recheck delayed publications, counts, picks and sentinel progress in the unchanged view before giving C/D the verified contract.

**Acceptance/Ladder:** L0–L2, transport/scope slice of G1 and G2; `world-state.test.mjs`, `block-store.test.mjs`, `live-map-performance.test.mjs`, backend `test_terrain.py` and `test_progressive_loading.py`, and isolated real-app checks. Do not count missed sentinels as successes. C verifies wide-view behavior. **Done/Never:** [shared](_shared-phase-1.md).

**First candidate:** `frontend/src/renderer/src/lib/terrainChunks.ts` and `tests/frontend/terrain-chunks.test.mjs`. Keep the existing four-section batch and server watch cadence. Compare initial discovery without a camera watch, alternating background lanes and separate cooldowns against the package A control at `626f208`.
