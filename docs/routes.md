# User-defined turtle routes

Select one online, controllable turtle, then choose **Route** (`route-square-2`)
in the yellow **Turtle tools** group in the left viewport toolbar, beside Manual
control. This group is hidden unless exactly one turtle is selected.
Click a terrain face to place a waypoint in the cell next to that face. Waypoints
cannot be placed inside known solid terrain.
Away from terrain, free placement uses the last waypoint's height
(the turtle's height for the first point).

- **X / Y / Z** constrains placement along that axis through the last waypoint,
  or through the turtle for the first point. A guide passes through the placement
  cube in both directions: X red, Y green, Z blue. Press the same key to unlock.
- **Shift+X / Shift+Y / Shift+Z** excludes that axis, holding its coordinate fixed
  and allowing movement in the other two (YZ / XZ / XY plane respectively).
  Guides show both free axes. Press the same combination to unlock, or use another
  axis shortcut to change the constraint. Guides disappear outside placement.
- **Backspace** removes the last waypoint.
- **Enter** pauses exploration, waits for idle, acquires exclusive control,
  refreshes the path from the turtle's current position, and follows it.
- **Escape** leaves the route editor. A confirmed route continues.
- **Stop route** cancels explicitly. An already-running action may finish.

Enter confirms placed waypoints even if the preview has not finished loading.
After control is acquired and the first path is validated, a green **Route
confirmed** notification appears at the viewport's bottom-right. It
disappears after three seconds or immediately when clicked. Failed confirmation
shows the route error instead of a success notification.

Notifications animate in and out and stack at the viewport edge, with at most
three visible. New notifications replace the oldest when the stack is full;
each has its own expiry and click-to-dismiss behaviour. Reduced-motion preferences
disable the visual motion.

Reached checkpoints are removed from the remaining route and its markers, and
remaining checkpoint numbers are updated. Click the **final checkpoint cube** to
extend it, place new checkpoints using the same axis/plane controls, then press
**Enter** to confirm the extension. This also works while the turtle is moving:
its confirmed route continues, and only confirmed additions enter the execution
queue. Escape discards unconfirmed additions without cancelling the running route.
If the turtle finishes before the extension is confirmed, confirming starts a new
route from its current position. Normal route limits and manual-takeover safety
still apply.

The backend previews a six-neighbour path through mapped air and provisional
unknown cells, while avoiding known solids and other computer positions.
The route preview is dashed and turns solid when you press Enter. While you
extend a running route, the new preview is dashed. Numbered waypoint cubes
have transparent fills and visible borders, with the number centred inside.
Waypoints are visited in placement order; the route is limited to
64 waypoints and 2,048 cells, with the existing bounded planner search budgets.
Markers are overlays: creating a route never changes map blocks.

Execution reuses the expiring, user/device-connection-bound manual lease with one
acknowledged action at a time. Turns count as actions. There is at least 120 ms
between actions; no movement queue, movement retries, digging or automatic
exploration resume. Before every translation the turtle inspects forward, above
and below after turning toward the next cell. The authenticated scan is validated
and stored before its acknowledgement returns. The next cell must have an air
observation: unknown cells are never entered blindly. A discovered solid, another
computer, or an acknowledged blocked movement excludes that cell and triggers a
new plan to the current waypoint. Failed/unconfirmed actions are never retried.
No route, missing scan support, lost control or planning limits stop execution;
128 obstruction exclusions and 2,048 travelled cells bound rerouting. Completion
releases the lease and leaves the turtle idle.

Confirmed routes run independently of the editor: switching tools, selection or
workspace, opening a menu, or losing window focus does not cancel them. Each
turtle keeps its own route. Taking Manual control of that turtle cancels its
route, waits for the outstanding action and lease release, then acquires manual
control; other turtles' routes are unaffected.

Execution is still page-bound: changing world/account, closing or reloading the
application, loss of availability, lease expiry, or a route failure stops it.
Background-tab timer throttling may expire a lease, in which case execution stops
safely. The device lease expires if release cannot be delivered. Routes are not
persisted or resumed after reload.

Deployment needs the updated frontend and backend plus a turtle update/reboot
for the new lease-bound `inspect` action and acknowledged pose/observations.
Old controllers stop with an update-required error rather than travelling blind.
