# Viewport orientation

The default visible orb labels are **X, Y, Z** on the positive axes only, without
plus signs. Negative-axis orbs remain visible and clickable but have no text;
tooltips/accessibility labels still identify positive/negative directions.
To use cardinal labels,
open **Account → World / dimension** and turn off **XYZ gizmo labels**.
This is a local display option; it does not change world coordinates or camera
behavior. It resets to XYZ on page reload.

The top of the 3D viewport has a full-viewport-width **toolbar banner**, with the
same measured height as the footer. Its dark background is 80% opaque so the map
shows through slightly. It overlays the canvas, has no resize/collapse control,
and remains the same height when space is tight. It is intentionally empty for now;
`ViewportToolbar` accepts children for future buttons/actions without adding
placeholder commands. Toolbar pointer interactions do not begin a map drag.

The top-right of the 3D viewport, below the toolbar with a 10 px gap, has a
camera-linked orientation gizmo. It stays
inside the viewport, beside (not over) the turtle diagnostics panel, and does not
intercept mouse or touch controls outside the orbs.

The gizmo defaults to **86 px wide** (about 25% smaller than the 114 px version), with no surrounding
circle/rim, center orb, or bottom legend. Axis orbs are filled: **X is red, Z is
green, and Y is blue**. Both ends of an axis share its color, and X/Z use the same
palette as the grid's origin axes. Labels use contrasting text; hover/keyboard
focus adds a white outline without replacing the orb's axis color.

A vertical strip of **three cube-icon buttons** sits 8 px beneath the gizmo,
aligned with its **right edge**. These are explicitly labelled visual placeholders;
they have no camera, turtle, or server actions. They show a tooltip explaining
that no action is configured. Tab enters the strip, Up/Down moves between slots,
and Home/End focuses the first/last slot. Interacting with the strip does not start
a map drag. When the map pane is too short or narrow, the gizmo and strip scale
down together to stay inside it rather than overlapping the explorer or logs.

- **N** is north (**−Z**), **S** is south (**+Z**).
- **E** is east (**+X**), **W** is west (**−X**).
- **Up** is **+Y**, making camera tilt visible.
- **Down** is **−Y**.

Markers rotate as you orbit the camera. Dim markers point away from the camera;
brighter markers point toward it. Hover highlights an orb; click/tap it to smoothly
rotate the camera to view from that side of the current focus point (for example,
N views from north looking south). You can also focus an orb with Tab and press
Enter/Space.
The eased transition takes about 450 ms and preserves the orbit target and zoom.
Dragging or zooming interrupts it, and another orb selection redirects it.
Hover alone never moves the camera. Panning, zooming, and focusing a turtle
remain unchanged.

If already viewing along the selected axis side, selecting that orb again flips
to the opposite side (for example +Y → −Y, or north → south). This also makes the
rear orb accessible when the two ends of an axis overlap on screen.

Turtle models use the same axes. The bundled GLB's screen faces local +X, so a
model-only 90° yaw aligns its front with −Z before applying the turtle's reported
heading. The old arrow is removed; the model itself shows the direction.
Telemetry and world coordinates are not modified.
Run `yarn test:orientation` to check all four model headings.

Run `yarn test:compass` from `frontend/` for axis/projection tests. The optional
`tests/frontend/live-browser-smoke.mjs` also checks placement, pointer
passthrough, label switching, rotation during an actual camera drag, click-to-view,
keyboard views, hover without movement, and repeated-axis inversion.

`tests/frontend/compass-style-smoke.mjs` provides a frontend-only browser check of
the compact size, filled colors, removed rings/hub/legend, and orb interactions,
plus the translucent toolbar and its button slot. The device-explorer smoke test
also checks footer-matched toolbar height and gizmo separation on desktop/mobile.
It uses Vite on port 15173 and Chromium remote debugging on port 19222; no backend
or Minecraft connection is needed.
