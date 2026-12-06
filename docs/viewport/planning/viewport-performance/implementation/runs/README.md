# Run records

**Status: research baseline only, 2026-12-06.** No implementation run yet. Add one dated file per actual verification run with target, rung, source and environment, coverage, timings and complete pass/fail/unmeasured results. Keep protected data and full raw local browser traces off Git.

| Research instrument | Target and durable summary |
| --- | --- |
| Real app with an isolated PostgreSQL fixture | [Browser run notes and discarded attempts](../../research/01-browser-retention.md) |
| Exact section, filter and wall controls | [Deterministic probe readings](../../research/02-compact-representations.md#1-the-table) |
| Standalone actual graphics backend control | [Renderer probe, negative leg and discarded runs](../../research/03-webgpu.md) |
| 275 frontend tests, frontend typecheck and 10 backend tests | [Baseline check commands and summary](../00-technique-review.md#what-was-measured-and-how) |

The documented Vite dev/Chromium stress command was verified on loopback ports 25173/29222 on 2026-12-06, Chromium 156.0.8078.47 and source `b80c47e`. One frontend-only 50,000-block run passed (40 synthetic event batches, 240 animation frames in the burst, 191 of 196 initial geometry instances retained). It also passed backlog resync and authorization-reset checks. Logs `/tmp/opencode/cc-viewport-stress.WMe3Ec`; both launched processes were stopped. This is an isolated component stress control, not evidence of live turtle pressure.
