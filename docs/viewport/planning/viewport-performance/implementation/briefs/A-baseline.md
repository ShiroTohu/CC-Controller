/home/shirotohu/Documents/Programming/CC-Controller-terrain-repair-integration

# A: Freeze the baseline and extend the proof fixture

Read [shared instructions](_shared-phase-1.md) first. **Owns:** `scripts/viewport/probe-browser{.sh,.mjs,-seed.py}` and manifest/test instrument paths reserved by the lead; redacted run summaries. **Reads:** [01](../../research/01-browser-retention.md), [02](../../research/02-compact-representations.md), and the [harness](../01-local-test-harness.md). **Block:** A; do not touch the app to gather a baseline without documenting isolated instrumentation.

1. Confirm control through normal endpoints and reproduce the smoke run; capture environment and lifecycle cleanup.
2. Add frozen `Wide Castle` workload, wide landmarks, empty control, repeatable cold/warm and replay conditions, real presentation markers, mutation/scope sentinels and attribution probes. Put observable G2 sentinels inside the unchanged view; reserve the distant clipping controls for a separate G1 presentation check.
3. Freeze the external runner for original, immediate and candidate controls, with corpus, thresholds, deadlines and separate renderable/presented measures. Record real and synthetic scope separately.

**Acceptance/Ladder:** L0/L1 `block-store.test.mjs`, `live-map-performance.test.mjs`, isolated backend `test_terrain.py` and `test_progressive_loading.py`, plus proof controls; G0/L2 corpus and manifest where authorized. **Done/Never:** [shared](_shared-phase-1.md).
