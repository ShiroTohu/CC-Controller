# Manual turtle control

## Disconnect diagnostics

HTTP 409 upload conflicts are rejected and reported without adding abuse strikes.
For example, an old queued block observation can overlap a turtle's newer stored
position. The observation remains rejected (no map overwrite), but repeated
conflicts no longer close the socket. Frame/ingestion limits and malformed-packet
enforcement still apply. This correction requires only a backend restart.

Upload-backoff notices are also handled by the independent socket observer, so
they are not lost while a manual action waits for completion. Global frame
backoff pauses background/immediate poses, blocks and logs. Essential action
results and heartbeat traffic remain enabled; movements are never replayed.
Backoff logs include the server limiter (for example, `blocks-org`), and code
1008 close reasons identify the rejected packet/limiter category.

The backend counts upload violations over a rolling 60-second window rather than
the entire connection lifetime. Each advertised per-limiter backoff window allows
five rejected in-flight packets before further rejects count toward the ten-strike
disconnect. Thus a device obeying repeated throttles is not treated as a flooder;
continued flooding and malformed packets still trigger enforcement. These changes
require both a backend restart and a turtle controller update/reboot.

Heartbeat acknowledgements are observed independently of manual-action execution.
CC's event scheduler does not replay websocket events that arrive while the
command coroutine is waiting for its movement worker. This previously allowed
continuous manual input to lose every heartbeat acknowledgement and hit the
20-second watchdog. The independent listener refreshes acknowledgements only for
the current server URL; no movement messages are buffered/retried and the real
heartbeat timeout remains enabled. This fix requires a turtle controller update
and reboot, unlike the separate backend traffic-budget fix.

Updated controllers log the underlying connection/heartbeat error when retrying,
and observe `websocket_closed`/`websocket_failure` events to retain server close
reasons/codes when the CC runtime supplies them. For example, code 1008 with
`Repeated invalid or excessive uploads` points to upload enforcement, while
`Heartbeat timed out` identifies a heartbeat acknowledgement failure. Upload
backoff messages identify the packet kind; packet rejections include the server's
reason. Reasons are bounded and control characters removed. Updating/rebooting
the turtle is needed for these diagnostics, independently of backend limit fixes.

Select one turtle to show the **Manual control** gamepad button in the viewport's
left toolbar. It requires a live connection, control permission, and an updated
controller advertising manual-control support. Unsupported/offline turtles cannot
queue movement.

Entering requests an explorer pause immediately, then waits for the turtle's
current action to finish and idle telemetry before acquiring control. If idle
cannot be confirmed, movement stays disabled. The camera switches to an angled
top-down orthographic view initially and follows the turtle without locking the
camera. Middle-drag orbits, scroll zooms, and Shift+middle-drag pans, just like
normal navigation. The user's angle, zoom and pan offset persist as the turtle
moves. Blocks obscuring its body fade
to 10% opacity; other cells of the same type are unchanged. Exiting restores the
previous camera and normal opacity, while preserving the user's block-type filter.

| Key | Turtle-relative action |
| --- | --- |
| W / S | Forward / backward |
| A / D | Turn left / right |
| Space | Up |
| Shift | Down |
| Escape | Exit manual control |

The first action sends on keydown when the turtle is ready. If an action is in
flight or rate-limited, the latest press is kept for one step even if released.
Holding a key continues after each acknowledgement, with a 10-actions/second cap
for fast-tick servers. Completed poses publish immediately, and the viewport
applies them on the next frame. One sent action may finish after exit; unconfirmed
actions are never retried. Blocked movement, typing in fields, opening menus/dialogs,
clicking away, window blur, and page hiding clear movement input. Selecting another
device, switching workspace, losing authorization/connection, or exiting ends the
session. The explorer remains stopped; it is never automatically restarted.
Movement does not dig or attack obstacles.

Use **Scan with Geo Scanner** in the viewport toolbar while driving a turtle
equipped with a scanner. It finishes the current movement, scans from the
confirmed position, and keeps the same manual session. Movement input is cleared
while scanning; press a movement key again when the sweep finishes. Results upload
in the background. Scanning during manual control requires an updated controller.

## Protocol and safety

`POST /api/v1/computers/{id}/manual?world_id=…&dimension=…` accepts only `begin`,
`ping`, `end`, `forward`, `back`, `turnLeft`, `turnRight`, `up`, and `down`.
All actions except `begin` require a secret session ID held only in browser memory.
Requests require authenticated, CSRF-checked scoped control permission. The server
allows one controller and one outstanding action per device, bounds request rates,
and rejects program requests while the manual lease is active.

Only during an authorized manual lease, the device frame budget increases from
1,000 to 3,200/minute to carry immediate poses, action results and bounded
background block/log uploads at the
10-actions/second cap. Block/log upload limits and the normal-mode budget remain
unchanged; position-upload backoff still applies.

The telemetry device/user/organisation buckets also increase only while that
device has a valid, authorised manual lease (2,000/10,000/40,000 per minute,
retaining their existing burst sizes). This includes manual acknowledgements,
immediate/background poses and heartbeats; otherwise sustained fast-tick input
could exhaust the normal 600/minute device telemetry bucket and disconnect a
legitimate controller. Lease expiry/release restores normal limits. The movement
cap, one-outstanding-action rule, expiry and no-retry policy remain unchanged.

The lease is bound to the authenticated user and current turtle connection,
expires after 15 seconds without renewal, and is invalidated on disconnect or
replacement. Movement messages expire after two seconds if not started. The Lua
controller validates the session, refuses movement unless idle, deduplicates request
IDs, and acknowledges completion or obstruction. A timeout has an unknown outcome;
the UI stops rather than retrying. Local X/Q clears manual ownership. Unexpected
disconnects leave programs stopped and let the lease expire without new movement.

Update/reboot the turtle controller to install `controller/manual.lua` and advertise
`manual_control: 1`. Existing enrollment, positioning and program controls remain
unchanged. Automated tests mock the controller and browser; live in-game verification
is still needed for server-specific movement timing and physical obstructions.
