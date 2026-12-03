# Planned work

Items here are proposals or agreed requirements, **not implemented features**.

## Turtle mining

See the [mining plan](mining-plan.md) for Mine, Search, and Quarry workflows,
server-run job recovery, and optional shulker packing.

## Interactive turtle terminal

Status: **TODO — requirements agreed; security/lifecycle decisions remain open.**

### Confirmed behavior

- [ ] Add **Logs / Terminal** tabs to the existing resizable bottom panel; preserve
  log filtering, history, and follow behavior.
- [ ] Target the currently selected turtle and clearly show its identity and
  connection/control status. No selection must not silently target another turtle.
- [ ] Run the turtle's **actual ComputerCraft shell**, not a browser-side command
  simulator or a restricted list of predefined commands.
- [ ] Support fully interactive programs such as `edit`: character-cell output,
  colors/palette, cursor position/blink, scrolling, keyboard input, paste, and mouse
  events. Translate browser input to ComputerCraft events, including Ctrl+T.
- [ ] Before granting terminal input/control, pause autonomous exploration and wait
  for its current native action to finish. This applies to the entire terminal
  session: arbitrary shell programs cannot reliably be classified as movement-only.
- [ ] Resume exploration only explicitly, after terminal control is released; a
  tab switch or browser reconnect must not automatically resume it.

### Proposed implementation and safeguards

- [ ] Allow one controlling browser session per turtle, with explicit acquire,
  release, busy, and offline states. Changing the selected turtle must never redirect
  queued keystrokes to the new selection.
- [ ] Mirror a turtle-side terminal surface and route input to its shell/program.
  Coordinate terminal ownership with the local dashboard so the dashboard does not
  overwrite interactive output or interpret ordinary typing as movement shortcuts.
- [ ] Restore an authoritative screen on reconnect without replaying old input or
  restarting the command. Whether a program survives disconnection is still an open
  decision below.
- [ ] Separate terminal traffic from logs and map telemetry. Batch incremental
  changed screen rows/cells, bound message sizes and queues, and recover from missed
  output with a screen snapshot rather than an unlimited backlog.
- [ ] Validate browser-session and device authority, organisation/world/device
  scope, and the controlling lease on terminal operations. Handle logout, revocation,
  device disconnect, and competing control requests explicitly.
- [ ] Provide a clearly visible release/stop action and local recovery path. Stop
  behavior must account for in-progress native actions; do not promise instantaneous
  interruption or sandboxing of arbitrary Lua.
- [ ] Specify terminal dimensions, panel resizing/scaling, and ComputerCraft glyph
  and key mappings so interactive programs remain usable.

### Decisions still needed

- **Permissions:** proposed initial access is the turtle owner and organisation
  administrators only. This has not yet been confirmed. Decide whether/how existing
  shared-control settings grant shell access; shared map/turtle visibility alone
  must not implicitly expose the terminal screen or grant terminal input.
- **Browser disconnect:** decide whether the running shell program continues like
  a physical terminal, or is stopped at its next safe yield. Input ownership must
  expire/release safely either way; reconnect must not replay commands.

Arbitrary shell access is trusted code execution on the turtle. It can read device
credentials, delete files, move/dig, alter positioning/controller code, or reboot.
Exploration pausing prevents conflicting controller actions; it is **not** a security
sandbox or a guarantee against destructive commands.

### Acceptance checks and documentation

- [ ] Test shell commands, prompts, `read`, `edit`, colors, cursor updates, scrolling,
  paste, mouse interaction, and termination input.
- [ ] Test exploration-to-terminal handoff, manual movement/pose reporting, explicit
  exploration resume, and interaction with the physical turtle dashboard.
- [ ] Test controller exclusivity, turtle selection changes, reconnect/screen
  recovery, bounded slow-client handling, and non-replay of input.
- [ ] Test ownership/shared-control policy, unauthorised screen access, logout,
  credential revocation, device offline states, and cross-organisation isolation.
- [ ] Document setup/upgrade requirements, permissions and risks, keyboard/mouse
  controls, lifecycle decisions, emergency stop/recovery, and known limitations.
