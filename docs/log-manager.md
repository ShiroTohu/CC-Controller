# Log manager

Choose **Log manager** beside **Viewport** and **Code editor** in the viewport
toolbar. Ctrl+PageUp/PageDown cycles through all three workspaces.

The log manager shows the same account/world/dimension-scoped recent live logs as
the bottom log panel, with message/device-ID search and a level filter. Explorer
selection scopes both views to the selected devices; **All devices** clears that
selection. Scrolling pauses auto-follow; **Latest ↓** resumes it.

Filters affect only the log manager, not the bottom panel, and survive workspace
switching. Switching retains the map and editor draft/history. The footer remains
visible. Signed-out users see an empty log manager, with no server subscription.

This is a read-only view of the existing bounded log buffer, not a server-history
browser. It does not add deletion, export, or security audit-log access.
