# Recovery plan

## Context and status

Repository files were accidentally deleted, leaving an older backup. This document
captures remembered functionality and the intended rebuild, not a claim that these
features currently exist. Update it as decisions are agreed and work is verified.

**Immediate priorities: authentication, the world grid, and turtle telemetry/logging.** Other features below
are recorded for later; their detailed design remains open.

## 1. Authentication — priority

The lost version had user authentication implemented with FastAPI. Its exact design
is unknown; replan it rather than attempting to reproduce an assumed implementation.

### Agreed and implemented design

See [authentication and ownership](authentication.md) for the agreed plan,
implementation, upgrade instructions and remaining deployment checks. The
`feat/authentication-and-enrollment` branch includes username/password and optional
OIDC, administrator-created accounts by default (plus invite/public modes),
organisation settings, private-by-default maps/turtles, server-issued device IDs,
30-minute one-use enrollment keys, revocable device credentials, scoped REST/live
events, rate/storage limits, and a temporary lil-gui settings panel.

### Original planning questions (now resolved in the authentication guide)

- Account provisioning: one administrator, invite-only accounts, or public signup?
- Session mechanism: browser cookies versus bearer tokens, including how the
  Electron client will authenticate.
- Session expiry, logout/revocation, and account recovery requirements.
- Authorization: shared access to all turtles, per-user ownership, or roles?
- Turtle authentication and enrollment: separate machine credentials rather than
  sending a user's password from Lua.
- Which installer/download endpoints should remain public, if any?

### Original implementation scope

- FastAPI user persistence, secure password hashing, login, current-user lookup,
  and logout with the chosen session mechanism.
- Protect REST data access and WebSocket connections consistently; enforce
  authorization for subscriptions and turtle commands, not just in the UI.
- Protect cookie-based sessions against CSRF where applicable; define allowed
  origins, credential storage, and HTTPS requirements for non-local deployments.
- Keep credentials and session secrets out of source control and logs.
- Sign-in and account/settings controls use lil-gui pending later UI/UX design. The
  existing diagnostics panel continues to use Radix Scroll Area.
- Test invalid credentials, expired/revoked sessions, unauthenticated requests,
  WebSocket authentication, and unauthorized turtle access.

## 2. World grid and fog — priority

### Implemented in the recovered codebase

- `WorldGrid.tsx` replaces the temporary grid helper with a single shader-based,
  camera-following grid whose lines stay anchored to world coordinates.
- Cells are 16 × 16 blocks, with stronger lines every four chunks. X/Z origin
  is offset by -0.5 to align with integer-centered cube edges.
- Grid height is Y = 63. The empty viewport targets sea level by default.
- The intersecting X and Z axes are red and green respectively, aligned to the
  same half-block-offset grid origin and sharing the grid's distance fade.
- Axes use the grid's default 1px derivative-based thickness in `#ff0000`
  / `#00ff00` inside the grid shader. They occupy the exact same Y = 63 surface;
  there is no separate axis geometry, height offset, or draw-order workaround.
- Grid fading and scene fog extend to 768 blocks; the camera has a bounded far
  plane and zoom distance. Chunk-level culling is **not** implemented yet; fog
  should not be counted as a geometry-rendering optimization.
- Verified frontend type checks, browser production build, and a headless-browser
  visual smoke test with an empty world. Interactive navigation and populated-world
  performance still need verification.

### Axis rendering research and correction

- The initial colored axes used separate line geometry at Y = 63.01, while the
  grid was a shader on Y = 63. This introduced a real separation visible at close
  zoom, and the two rendering paths had different fading/line-width behavior.
- Drei's [Grid documentation](https://drei.docs.pmnd.rs/gizmos/grid) and installed
  implementation expose cell/section colors and thicknesses, but no separate
  X/Z-axis color settings.
- Implemented correction: a project-owned shader draws both the grid and axis
  masks using the same coordinates, derivative-based anti-aliasing, and distance
  fade. Red X, green Z, and the half-block offset are retained. Axes now use the
  same line-width calculation as the grid's section lines, without independent
  device-pixel-ratio scaling, to keep zoom behavior consistent.
  Browser visual smoke test, frontend type checks, and browser build pass.

### Remembered behavior / requirements

- A Blender-like ground grid in the 3D viewport.
- Each grid square represents one Minecraft chunk: **16 × 16 blocks**.
- Offset the grid to align its lines with block edges at chunk boundaries, not
  block centers. Account for the renderer's block-coordinate convention.
- The grid sits at Minecraft sea level and appears to extend infinitely.
- Fog softens the distant scene; performance was part of the original intent.

### Proposed implementation scope (pending agreement)

- Use world-aligned chunk boundaries on the X/Z plane, including at negative
  coordinates. If blocks are centered at integer coordinates, grid lines belong
  at `16n - 0.5` on each axis; if block coordinates represent minimum corners,
  lines belong at `16n`. Confirm the renderer convention before implementation.
  Camera movement must not shift chunk boundaries.
- Use a shader-based or camera-following grid to create an infinite appearance
  without creating infinite geometry.
- Use **Y = 63** as the proposed Overworld sea-level reference; confirm the exact
  visual plane and whether other dimensions/worlds need configurable heights.
- Fade the grid into distance fog without an obvious hard edge.
- Pair fog with a bounded render distance or chunk culling for actual performance:
  fog alone does not stop distant geometry from being drawn.
- Verify chunk scale, block-edge alignment, sea-level alignment, negative coordinates, camera movement,
  and behavior with an empty world or a large set of blocks.

## 3. Turtle representation and live updates

Implemented on `feat/turtle-live-telemetry`: live pose/heartbeat events, GLB model
rendering with a cardinal facing marker, explicit camera focus, and reconnect
snapshots. See [the telemetry guide](turtle-telemetry.md) for verification and limits.

- Restore rendering of each turtle's position and orientation in the 3D viewport.
- Reflect movement and direction changes from live backend updates without a
  page reload; reconcile state after reconnecting.
- Turtle model is stored at
  `frontend/src/renderer/src/assets/models/turtle.glb` and is wired into the renderer.

## 4. UI foundation

- Use **Radix Primitives** for accessible UI behavior, with custom styling; Radix
  Primitives are not a complete visual theme.
- The right panel now holds turtle status/focus controls. A separate bottom log
  panel sits beneath the viewport, leaving the desktop right panel full height.
  Selection filters logs; Radix scrolling, follow/latest behavior, and responsive
  stacked layout are verified by the browser smoke test.

## 5. Turtle telemetry and logging — priority

Initial implementation is available on `feat/turtle-live-telemetry`: idle boot
dashboard with name/connection/heartbeat/pose, colored keyboard/mouse-scroll logs,
local movement and explicit scanning controls, bounded memory queues, automatic
reconnect, SQLite log retention, and a live browser diagnostics panel using Radix
Scroll Area. Authentication has since been added on its own feature branch;
general remote command execution remains separate.
Mocked Lua, backend integration, frontend state, and browser smoke checks cover
the new paths; real in-game verification is still required.

### Autonomous exploration

The former climb-over-obstacles spiral is replaced by bounded, non-destructive
3D frontier surveying with known-air A* routes, all-six-neighbor inspection,
fuel-aware return, and pause/resume checkpoints. Air observations clear stale
rendered blocks. See [exploration controls, bounds, and verification](exploration.md).
Simulated trees/caves and the browser air-update path are tested; an actual
Minecraft expedition and review of its resulting map are the next acceptance step.

Restore useful turtle data and diagnostics as part of the initial rebuild, not as
a later enhancement. The exact telemetry schema and storage design still need
agreement.

- Restore in-game visibility into connection status, heartbeat, and errors.
- Provide richer turtle telemetry. Proposed baseline: identity/label, position,
  orientation, connection state, last heartbeat/last seen, and recent errors.
  Confirm whether fuel, inventory, and running-program status are also needed.
- Make current status and incoming diagnostic updates available to the frontend;
  mark stale or disconnected turtles explicitly rather than showing old data as live.
- Aggregate diagnostic logs centrally. The initial implementation uses SQLite
  with a 1,000-entry per-turtle cap and a WebSocket stream; longer-term retention
  and audit requirements remain open.
- Distinguish operational logs from user-command/audit events; avoid recording
  secrets and define behavior while a turtle is disconnected.
- Verify heartbeat timeout, disconnect/reconnect, telemetry updates, and error
  reporting end to end from the Lua client through the backend to the frontend.

Turtle interaction/control is also part of the recovery scope, with authorization
aligned to the new authentication design; its implementation order remains open.

## 6. Debug tools

- Provide an explicit toggle for viewport debug tools using **lil-gui**.
- Keep debug controls out of the normal viewport unless enabled.
- Specific controls remain to be defined; grid, fog, and render-distance controls
  are candidates, not agreed requirements.

## Already prepared in this recovery session

- Dockerfiles and Compose configuration for a local API and browser frontend,
  with persistent SQLite storage. Compose configuration validated; image builds
  and runtime verification were blocked by Docker socket permissions.
- Turtle model moved into its own frontend models folder and documented.
- README AI-assistance disclaimer reworded.

## Next planning decisions

1. Verify enrollment and rate/backoff behavior in Minecraft and test a configured
   real OIDC provider. Automated backend/Lua/browser checks cover the local paths.
2. Decide whether grid height needs per-dimension/world settings.
3. Decide whether to add fuel, inventory, and running-program telemetry.
4. Design the full panels/interaction UX and review deployment security before
   exposing the development service publicly.
