# Correcting turtle drift

Select a turtle and open **Edit position** in its details viewer. Pause exploration
and wait for idle, and exit manual control first. Enter the actual Minecraft X/Y/Z
coordinates and cardinal facing, then choose **Apply correction**.

This changes the turtle's saved `position.json` and live reported pose; it does
not physically move/turn the turtle, relocate existing blocks, or resume a
program. Incorrect coordinates will misplace future observations, so verify the
actual turtle location in-game first. Existing map data is preserved.

The controller must be updated/rebooted for correction support. Only an online,
idle turtle with control permission can be corrected. The UI acquires the same
exclusive, user/device-connection-bound lease as manual control, requires an idle
acknowledgement, sends one validated expiring/deduplicated correction, and releases
the lease. Corrections are never queued or automatically retried. If an outcome
is unknown, check reported coordinates before trying again. A failed release
expires after at most 15 seconds. No API-side-only database edit is used: the
turtle persists the change and publishes its pose before acknowledging (subject
to telemetry backoff). Editing is audited by the backend.

Planner pause reasons, including `EXPLORATION_SEARCH_SECONDS` budget exhaustion,
use the theme's warning colour and a warning border in the turtle details.
