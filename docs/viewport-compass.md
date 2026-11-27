# Viewport orientation

The default orb labels are **+X/−X, +Y/−Y, +Z/−Z**. To use cardinal labels,
open **Access settings → World / dimension** and turn off **XYZ gizmo labels**.
This is a local display option; it does not change world coordinates or camera
behavior. It resets to XYZ on page reload.

The top-right of the 3D viewport has a camera-linked orientation gizmo. It stays
inside the viewport, beside (not over) the turtle diagnostics panel, and does not
intercept mouse or touch controls outside the orbs.

The compact gizmo is **76 px wide** (half the former size), with no surrounding
circle/rim, center orb, or bottom legend. Axis orbs are filled: **X is red, Z is
green, and Y is blue**. Both ends of an axis share its color, and X/Z use the same
palette as the grid's origin axes. Labels use contrasting text; hover/keyboard
focus adds a white outline without replacing the orb's axis color.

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
the compact size, filled colors, removed rings/hub/legend, and orb interactions.
It uses Vite on port 15173 and Chromium remote debugging on port 19222; no backend
or Minecraft connection is needed.
