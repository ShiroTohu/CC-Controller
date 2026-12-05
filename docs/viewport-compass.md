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
circle/rim, center orb, or bottom legend. Axis strokes use theme colours:
**X is red, Y is green, and Z is blue**, matching the grid's axis convention.
Orbs use the theme surface and text colours; hover/keyboard focus uses the theme
hover surface and accent outline. The clock and gizmo use the default UI font.
The clock visibly labels its Minecraft time as **In-game time**, with the label
and time at the same size and alignment.
The footer groups its statistics on the right, followed by a vertical divider
and the version at the far-right edge. Its monospace font is unchanged.

A vertical strip of **Zoom / Pan / Orthographic view** buttons sits 8 px beneath the gizmo,
aligned with its **right edge**. Buttons are 32 × 32 px with 20 px icons, inside
the original shared background panel. Hold **Zoom** and drag up to zoom in, down
to zoom out. Hold **Pan** and drag in any direction to move the view in screen
space without rotating it. Pointer capture keeps both gestures working outside
the button. Release, Escape, cancellation, window blur, or leaving the viewport
workspace ends the gesture. The buttons do not start a canvas orbit or send
anything to the turtles/server.

Click **Orthographic view** to toggle perspective/orthographic projection. Its
highlight reflects orthographic mode. Switching preserves the viewing side,
orbit target, and apparent scale at the target plane, including after zoom/pan.
Resizing preserves the orthographic vertical framing. Scroll zoom, canvas orbit,
gizmo/numpad views, and turtle focus continue to work in both projections.

Orthographic depth extends on both sides of the camera eye so the grid is not
cut at the eye plane. Block inspection and chunk picking use that same depth
range. Perspective retains its positive near plane.

Tab enters the strip, Up/Down moves between slots,
and Home/End focuses the first/last slot. Enter on Zoom zooms in; Shift+Enter zooms
out. Shift+Up/Down also zooms when Zoom is focused, and Shift+arrow keys pan when
Pan is focused. Enter/Space toggles projection. Interacting with the strip does not start
a map drag. When the map pane is too short or narrow, the gizmo and strip scale
together to stay inside it rather than overlapping the explorer or logs.

A **separate toolbar** sits at the viewport's left edge, 10 px below the toolbar.
**Cursor** is the default in Object Mode. **Mine** starts a mining area. In
Mining Mode, **Chunk Select** toggles the chunk brush. Use the green checkmark
at the bottom of the toolbar or press **Enter** to add the preview as editable
shapes. The red brush clears the preview.

Selecting one turtle adds a **Manual control** gamepad button at the bottom of
the left toolbar. It safely pauses exploration, uses an angled orthographic
follow camera, and enables held W/S/A/D, Space and Shift movement after idle is
confirmed. See [Manual control](manual-control.md) for prerequisites and safety.

In Cursor mode, **left-drag a rectangle** to select turtles whose projected centres
fall inside it. An ordinary rectangle replaces device selection; **Shift-drag**
adds to it. An empty rectangle clears selection unless Shift is held. Selection
is centre-based (including occluded turtles), limited to the camera frustum, and
does not include explorer-only computers without a rendered model. The rectangle
uses the active theme and never issues device commands. A 5px drag threshold keeps
ordinary clicks and double-clicks intact; middle-button and touch navigation remain
unchanged. Escape, window blur, capture loss, and tool/workspace/scope changes cancel
an unfinished rectangle without committing selection.

**Double-click** a visible block or turtle to center and zoom the camera.
In Mining Mode, double-click a mining shape or visible job region to smoothly
fit it in the viewport in either **Cube Select** or **Face Select**. **Numpad `.`**
does the same thing for the hovered target. With no target under the pointer,
it frames the current device selection. Both camera projections are supported.
In Mining Mode, switch to **Cube Select** to scale a whole shape with **S**.

This toolbar is **1.4× larger**:
44.8 px buttons with 28 px icons. It has no
shared background or border; each button retains its own surface. It scales down
independently if needed to fit a short viewport. The original right-hand group is
not moved, resized, or restyled, and each group has independent keyboard navigation.

- **N** is north (**−Z**), **S** is south (**+Z**).
- **E** is east (**+X**), **W** is west (**−X**).
- **Up** is **+Y**, making camera tilt visible.
- **Down** is **−Y**.

### Blender-style numpad views

With the Viewport workspace active, **Numpad 1** views from **+Z** (front),
**Numpad 3** from **+X** (right), and **Numpad 7** from **+Y** (top).
Hold **Ctrl** for **−Z / −X / −Y** (back / left / bottom). Minecraft is Y-up,
so these preserve Blender's front/right/top positions rather than its Z-up axes.
These axis shortcuts and the gyroscope's axis buttons switch to orthographic
projection. A middle-button drag to orbit away from the axis view returns to
perspective, preserving the pivot and apparent scale. Pan and zoom keep the
current projection.
The existing smooth camera transition preserves the orbit target and zoom.
Repeating a shortcut keeps the requested side; gizmo clicks still toggle sides.
Only the numpad keys are used, including with Num Lock off. Ordinary number keys,
text fields, the code editor, open dialogs/menus, and Alt/Shift/Meta combinations
are unaffected. Orbiting and zooming can interrupt the transition as before.

### Blender-style canvas navigation

The viewport follows the core bindings from the
[Blender navigation manual](https://docs.blender.org/manual/en/latest/editors/3dview/navigate/navigation.html),
adapted to Minecraft's Y-up coordinates:

| Input | Action |
| --- | --- |
| Middle-button drag | Orbit around the current pivot |
| Shift + middle drag | Screen-space pan |
| Ctrl + middle drag | Zoom in/out |
| Ctrl + Shift + middle drag | Dolly camera and pivot together; switches to perspective |
| Wheel | Zoom |
| Shift + wheel | Pan vertically/horizontally according to wheel axis |
| Numpad 2 / 4 / 6 / 8 | Orbit in 15-degree steps |
| Ctrl + Numpad 2 / 4 / 6 / 8 | Pan in steps |
| Numpad 9 | Orbit 180 degrees around world Y |
| Numpad + / − | Zoom in/out |
| Numpad 5 | Toggle perspective/orthographic |
| Home | Frame all loaded blocks and devices |
| Numpad . | Frame selected devices; no selection is a no-op |

Left-click/drag no longer orbits or pans: it remains reserved for device selection
and future editing tools. Right-drag no longer pans. Right-click or Escape during
a middle-button gesture cancels it and restores the starting pose, pivot, zoom,
and projection. Releasing middle-button commits the gesture. Pointer capture,
window blur, workspace changes, and unmount cleanup prevent stuck gestures.
Touch navigation and the right-hand navigation toolbar remain available.

Shortcuts are disabled in editors, form fields, dialogs/menus, and inactive
viewport workspaces. Repeating step-orbit/pan/zoom keys is supported. Home still
serves focused tree/toolbars that handle it themselves. Framing uses the currently
authorized, loaded data and existing camera distance/zoom limits.

This is not a complete Blender UI clone: Alt-middle-click pivot picking/axis
snapping, roll, Shift+B region zoom, camera-view flipping, and brush-stroke
framing are not implemented.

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
