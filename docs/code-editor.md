# Code editor workspace

Select **Code editor** beside File / Edit / View to replace the viewport area
with **React CodeMirror** (`@uiw/react-codemirror`). Select **Viewport** to return
to the map. The toolbar, explorer/diagnostics, world pull-up, and logs stay in place.

**Ctrl+Page Up** cycles forward through Viewport / Code editor, and **Ctrl+Page
Down** cycles backward, wrapping at either end. The shortcuts work while editing
and preserve the editor/canvas instances and draft. They defer to open dialogs.

The editor is a **local Lua scratchpad** (`untitled.lua`), with line numbers,
Lua syntax highlighting, search, and undo/redo. Its colors follow the selected
Kanagawa theme. Tab leaves the editor rather than trapping keyboard focus.

- CodeMirror is lazy-loaded on first use. Switching views keeps its editor
  instance, selection, draft text, and undo history.
- During loading, a **Loading** label with a Radix spinner on its right slides
  up into the viewport's bottom-right corner, then slides below the frame when
  ready. It also covers file reads, world connection/snapshot and 3D asset loading. It never
  blocks clicks and respects reduced-motion preferences. Only the spinner
  component is imported from Radix Themes; its global styles are not loaded.
- The map canvas stays mounted with the same camera; its frame loop pauses while
  hidden. Live world data still updates, so returning shows the current map.
- Draft text also survives world/dimension changes during the same session.
  The editor instance/history may reset when changing world/dimension.
- Drafts are **memory-only**: they are not saved to browser storage or sent to
  the server/turtles. Reloading, logging out, session expiry, or changing accounts
  clears them. Copy out anything you want to keep first.
- Signed-out visitors can use the local editor after dismissing login; this does
  not open a private world stream or expose a previous account's draft.
- A full-height **Files** panel opens on the workspace's left, below the toolbar
  and all the way to the bottom, alongside the logs and footer. Drag its right
  divider to resize; keyboard Left/Right arrows also work (Shift for larger
  steps). Double-click the divider or press Home to reset. Width is kept during
  view switches and clamped on smaller windows to leave space for the editor.
  Select a turtle in the device explorer to list its live filesystem. Expand folders on demand; **Load
  more** pages through larger directories, and **Refresh** reloads from the root.
  Folder buttons support keyboard Tab and Enter/Space. This panel uses the same
  Kanagawa colors as the editor.
- File browsing is **owner-only**, even when turtle visibility or control is
  shared. Offline, unselected, and older-controller states explain what is needed.
  Changing turtles/worlds or losing the connection clears the displayed files;
  late replies from the previous selection are ignored. Nothing is persisted in
  browser storage, server tables, or telemetry broadcasts.
- Listings expose **names and file/directory types only**. Click a file (or press
  Enter/Space on its row) to fetch its contents into a focused, **read-only**
  CodeMirror preview. Its path appears in the editor header and its row is
  highlighted. **Back to scratchpad** returns to the same local editor instance,
  preserving unsaved text and undo history. Reads never overwrite the scratchpad.
  Failed reads leave the previous document intact and display an error. Changing
  turtles/worlds, losing the connection, logout, or account changes clear the
  preview; late replies cannot reopen an old turtle's file.
  File browsing requires a single selected turtle; multi-selection shows the
  shared diagnostics instead and clears any previous file preview.
- File previews support **UTF-8 text up to 64 KiB**, including empty files.
  Binary/non-UTF-8 files and larger files report an error. `credentials.json`
  (case-insensitive, in any directory) is denied by both backend and turtle so
  controller enrollment secrets cannot be exposed through the editor. Previews
  are memory-only and are never broadcast, saved in server tables, or cached by
  the browser. No file saving, device upload, deletion, or execution is provided.
  File → Save As / Import still manage **world backups**, not editor files.

Deploy the updated backend and rebuild the frontend. Manually update the turtle
controller (including `controller/filesystem.lua`) to enable file browsing; old
controllers keep working without it. No database migration is needed. The
application stack is not automatically restarted by this change.

The authenticated, CSRF-protected endpoint is
`POST /api/v1/computers/{id}/directory?world_id=…&dimension=…`, with
`{"path":"/", "offset":0}`. Paths must be canonical absolute turtle paths
(at most 512 UTF-8 bytes); no traversal, shell, or arbitrary program is accepted.
The websocket uses `directory_list` / `directory_result`, connection-fenced request
IDs, five-second expiry/timeout, and at most one pending listing per turtle.
Pages contain at most 16 names (128 UTF-8 bytes each), keeping replies within the
16 KiB ingestion limit. Folders over 10,000 entries or with unrepresentable names
return an explicit limit error rather than silently hiding files. Pagination is
live, not a filesystem snapshot; refresh if files change between pages.

`POST /api/v1/computers/{id}/file?world_id=…&dimension=…`, with
`{"path":"/main.lua"}`, uses the same owner-only authentication, scope and CSRF
checks. Updated turtles advertise `file_read: 1`; older listing-only controllers
show an update-required message when a file is selected. The `file_read` /
`file_result` websocket protocol reads one bounded snapshot and emits ordered
4 KiB hex-encoded chunks, each below the 16 KiB frame limit. The backend checks
request/connection identity, path, offsets and total size before returning any
text, and sets `Cache-Control: no-store`. Reads expire/time out after five seconds;
one read may be pending per turtle and requests are never queued while offline.

`tests/frontend/code-editor-smoke.mjs` uses synthetic data to check replacement
of the viewport, editing/history, view/world switching, theme/mobile layout,
retained canvas identity, and clearing account drafts on logout.
`tests/frontend/file-tree-smoke.mjs` checks lazy folders, paging, keyboard access,
refresh/retry, click/keyboard file opening, focus, preview errors, late responses,
owner/offline states, Strict Mode, mobile sizing,
and editor retention. Backend and mocked Lua protocol tests cover authorization,
validation, credential protection, expiry, disconnects, and bounded listings/reads. Actual in-game
CC:Tweaked behavior still needs verification.
