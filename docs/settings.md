# Settings

Left navigation switches between **Settings** (world/device/admin controls),
**Account** (identity details, logout/OIDC linking and Minecraft appearance),
and **Keybinds** (editable application keyboard shortcuts and a reference
for fixed controls). Server administrators also see **Admin** for
[exploration limits](exploration-regions.md#survey-style). The main content
appears on the right, including on mobile. Switching views preserves account
and access settings drafts and does not reload account data or issue keys.

The Settings dialog uses Radix primitives: Dialog for the modal, Collapsible for
sections, Form for labelled fields and validation, and AlertDialog for credential
revocation confirmation. lil-gui is no longer used or installed.

All accounts retain identity, logout/OIDC linking, world/dimension selection,
XYZ labels, enrollment/replacement keys, and credential revocation. Organisation
owners/admins also see sharing, invitations, password-reset keys, member roles
and status, and world creation. Server administrators additionally see user
creation, OIDC binding, and server policy. Backend permissions remain unchanged.

In the Account view, **Minecraft appearance** is a separate collapsible section
below account identity details, with username/UUID, Update skin, hat-layer and
Use Steve controls. The top-right profile menu contains only Account settings and
Log out. Account settings opens the Account view directly; File → Settings opens
the general Settings view. Switching navigation preserves drafts and scrolls to
the top of the new view.

Requests are serialized while pending, with visible success/error feedback and
draft retention on errors. Initial-load errors have a Retry action. Issued keys
can be copied or hidden and disappear at expiry, when the dialog closes, or when
account/world scope changes. Initial passwords are cleared on submission. Account
settings and secrets are not persisted to browser storage.

## Editing keybinds

Each section, including Fixed controls, can be collapsed using its heading.
Sections start expanded; collapsing a section cancels any pending key capture.

Action names appear on the left, with binding buttons on the right. Click a
binding to show **Waiting for input…**, then press a key or modifier combination.
Escape cancels without closing Settings. Clicking elsewhere, switching views,
closing Settings, hiding the page or losing focus cancels capture too. Bare Shift
can be used for manual movement; other modifiers require a non-modifier key.

Bindings save immediately in this browser under `cc-controller.keybinds.v1` and
take effect for workspace switching, viewport tools, camera shortcuts, manual
movement and folder rename/context actions. Numpad keys remain distinct from the
number row. Keyboard layouts use physical key codes. **Reset to defaults** clears
all overrides. Blocked browser storage reports an error without changing the
active binding. Malformed saved data falls back to valid defaults.

Conflicting bindings within a shared context (including global workspace
shortcuts) are rejected. Viewport-only and manual-only bindings may overlap.
Escape, list-navigation keys and common browser/editor shortcuts are reserved;
standard mouse gestures remain fixed and are shown separately. Custom shortcuts
do not execute while recording input or using settings dialogs, and ordinary
typing does not trigger custom workspace keys. The original Ctrl+Page Up/Down
workspace cycling still works in the editor unless rebound. Changing a movement
binding clears held movement and never queues or retries a turtle action.

Verification: `node tests/frontend/settings-smoke.mjs` against the frontend-only
account fixture, Vite on port 15173 and Chromium debugging on port 19222.
`keybinds-smoke.mjs` verifies capture, persistence, conflicts, layout and actual
tool/camera/workspace remapping; `manual-control-smoke.mjs` checks movement
rebinding and held-input safety using mocked turtle acknowledgements.
