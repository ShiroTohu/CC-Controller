# Shared package instructions

**Status: proposed, 2026-12-06.** Applies to waves 0–3 as authorized. Read [plan §§2–7](../2026-12-06-viewport-performance.md), [spec](../../../../../specs/viewport/2026-12-06-001-viewport-performance.md) and [harness](../01-local-test-harness.md). Rulings 1–5 and the §5.7 never-list apply verbatim. No brief grants access to real data or work outside its package.

**Template:** Inventory the exact file scope; preserve current behavior in the baseline; make one attributable change; run the assigned ladder gates and negative controls; record measured outcomes, failures and remaining limits; integrate only after review.

**Ladder:** L0 deterministic and existing tests; L1 isolated normal app; L2 authorized frozen Stonehill or labeled synthetic paired runs; L3 target-context experiments and integrated review where relevant. Add applicable checks; do not skip a gate. One package and one heavy run at a time by default.

**Done:** state exact paths, control and candidate revisions, test commands and outputs, run IDs and denominators, authorized signed commits, declined findings, and blockers. Give the lead the evidence before requesting integration.
