# Viewport orientation

The top-right of the 3D viewport has a camera-linked orientation gizmo. It stays
inside the viewport, beside (not over) the turtle diagnostics panel, and does not
intercept mouse or touch controls.

- **N** is north (**−Z**), **S** is south (**+Z**).
- **E** is east (**+X**), **W** is west (**−X**).
- **Up** is **+Y**, making camera tilt visible.

Markers rotate as you orbit the camera. Dim markers point away from the camera;
brighter markers point toward it. This is an orientation indicator, not a
camera-snap control. Panning, zooming, and focusing a turtle remain unchanged.

Turtle models use the same axes. The bundled GLB's screen faces local +X, so a
model-only 90° yaw aligns its front with the −Z heading indicator before applying
the turtle's reported heading. Telemetry and world coordinates are not modified.
Run `yarn test:orientation` to check all four model/indicator headings.

Run `yarn test:compass` from `frontend/` for axis/projection tests. The optional
`tests/frontend/live-browser-smoke.mjs` also checks placement, pointer
passthrough, and rotation during an actual camera drag.
