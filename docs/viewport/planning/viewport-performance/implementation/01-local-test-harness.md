# The local proving harness

**Status: proposed extensions, 2026-12-06.** [Evidence standard](../evidence-standard.md). Current probes establish a reproducible floor; the additions below are future work.

| Silent defect | Minimum rung and positive/negative control |
| --- | --- |
| Exact records lose known air, manual state, latest authorized winner or negative coordinates | L0: compare every ordinal and each property with current JSON/legacy controls. Turning explicit air into unknown must fail. L1: exercise latest-wins and older body after newer deletion. |
| Same-account visibility change leaks terrain or a stale worker result | L1: delay real HTTP/worker delivery through same-ID revocation; confirm empty counts/lookup, no hits and no old pixels or late publications. A separate transient reconnect keeps permitted coverage. |
| Index/body/mesh lanes starve while warm near work keeps the UI busy | L1: trace eligible time, use late-page and old-queue sentinels, enforce API and watch budgets with two tabs, separate injected retry. Startup with no focus and rapid watch changes is required. |
| Camera sees only local terrain or fog hides ready data | L1: detached mapped landmarks outside old orbit/clipping/fog limits, empty and early Fit controls, perspective and orthographic, same camera path and stable sample pixels. |
| A fade transition exposes holes, stale matches or exceeds memory cap | L1: selected interior block across a shared boundary, four-state baseline images (before, pending, committed, retoggle), precise hits and visible counts. Repeat with writes and old work completing late. |
| Memory moves to worker, pending/upload copies or picking instead of falling | L2: snapshot graph of main and worker retention separately, typed/backing object de-duplication, sample transient peak and three pan/return plateaus, GL allocations separately from OS memory. |
| Faster A/B has skipped rendering, dropped updates or mixed clocks | L1 then L2: tie scoped revision to rendered checkpoint, account for superseded edits, fixed writer replay and identical path. Capture screenshot/readback controls outside frame-cadence scoring windows. |
| Wrong WebGPU backend or missing shader/tool feature | Optional L3: native device/context gate, forced fallback control, screenshot and standardized picks/visibility/caster comparisons, lost-device recovery to existing WebGL. |

## Fixture and phases

1. **Create:** build the real frontend and use the [disposable browser probe](../../../../../scripts/viewport/probe-browser.sh) pattern for private-socket PostgreSQL, loopback API and ephemeral Chromium. Use `sqlite:///:memory:` for existing fast backend tests only. No request goes to the live controller.
2. **Seed:** keep the 99-section fixture as smoke. Propose a named `Wide Castle` variant with separated clusters beyond the old view thresholds, interior filter matches, air and sparse/dense sections, multi-height lighting and varied partial shapes. Choose the two populated sizes and distributions based on approved Stonehill aggregates or document the synthetic rationale. Reproduce SQLite known-air and visibility controls through the PostgreSQL path as needed.
3. **Write and read:** use deterministic real REST writes for controllable edits, plus isolated replay through the actual turtle upload path for statements about telemetry. Match writers, changed cells/sec, touched sections and scope. Use unique sentinels and tail data; terminal markers in the current script reach a worker, not yet the screen.
4. **Verify:** separate readiness from presented landmarks, apply G0–G5 as applicable, alternate baseline/candidate order, and save redacted manifests with frozen settings, source snapshot, per-run timing/memory and cleanup. Present unsupported and unmeasured metrics explicitly.

## Commands

Run from the repo root with frontend dependencies installed. For a new backend checkout, install the locked environment with `(cd backend && uv sync --locked)`. Set `PYTHON` to the absolute path of that environment's Python (or the approved existing repo-compatible virtualenv), and use the same interpreter for both tests and the browser probe:

```bash
PYTHON="${PYTHON:-$PWD/backend/.venv/bin/python}" # Override with an absolute virtualenv path.
node --experimental-strip-types --test tests/frontend/{block-store,block-type-filter,block-picking,terrain-meshing,live-map-performance,viewport-statistics,manual-view}.test.mjs
node --experimental-strip-types --test tests/frontend/*.test.mjs
(cd backend && DATABASE_URL=sqlite:///:memory: "$PYTHON" -m pytest -q tests/api/test_terrain.py tests/websockets/test_progressive_loading.py)
npm --prefix frontend run typecheck
PYTHON="$PYTHON" bash scripts/viewport/probe-browser.sh
node --experimental-strip-types scripts/viewport/probe-representations.mjs
node scripts/viewport/probe-renderer.mjs
```

The last two probes cover encoding equivalence and standalone graphics backend checks. Baseline verification used Node 26.12.1 and backend Python 3.13. A owns expanded reports. Never point repeat-load or write probes at a shared system.

The optional frontend-only stress flow is a Vite **dev** entry point with synthetic WebSocket events, separate from the production web build/private API probe. From the repo root choose unused loopback ports (override `WEB_PORT`/`CDP_PORT` if needed):

```bash
(
  set -euo pipefail
  web_port=${WEB_PORT:-15173}
  cdp_port=${CDP_PORT:-19222}
  scratch=$(mktemp -d /tmp/opencode/cc-viewport-stress.XXXXXX)
  vite_pid= browser_pid=
  cleanup() {
    for pid in "$browser_pid" "$vite_pid"; do
      if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; fi
    done
    wait || true
    printf 'Disposable logs/profile: %s\n' "$scratch"
  }
  trap cleanup EXIT
  API_PROXY_TARGET=http://127.0.0.1:1 frontend/node_modules/.bin/vite \
    --config frontend/vite.web.config.ts --host 127.0.0.1 --port "$web_port" --strictPort >"$scratch/vite.log" 2>&1 &
  vite_pid=$!
  "${CHROMIUM:-chromium}" --headless=new --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader \
    --remote-debugging-port="$cdp_port" --user-data-dir="$scratch/profile" about:blank >"$scratch/chromium.log" 2>&1 &
  browser_pid=$!
  SMOKE_WEB="http://127.0.0.1:$web_port"
  SMOKE_DEBUGGER="http://127.0.0.1:$cdp_port"
  curl -fsS --retry 8 --retry-connrefused "$SMOKE_WEB/tests/live-map.html" >/dev/null
  curl -fsS --retry 8 --retry-connrefused "$SMOKE_DEBUGGER/json/version" >/dev/null
  SMOKE_WEB="$SMOKE_WEB" SMOKE_DEBUGGER="$SMOKE_DEBUGGER" node tests/frontend/live-map-stress.mjs
)
```

The trap stops only the launched processes. Remove the disposable run directory when its logs are no longer needed. This stress test verifies overlapping edits and resync; it does not cover all of G1.
