# Device explorer

The right-side panel contains a file-explorer-style **Devices** tree instead of
the former turtle cards. This first version lists **enrolled turtles and other
ComputerCraft computers already supplied by the scoped live stream**. It does not
add peripheral discovery, filesystem access, new device firmware, or command controls.

```text
Devices
├─ Scout          #2 · Turtle · Online
├─ Base terminal  #7 · Computer · Online
└─ Turtle #11     #11 · Turtle · Offline
```

## Selection and diagnostics

- Expand/collapse the Devices root by clicking its row. Entries are ordered by
  server device ID and show a type icon, label (or fallback name), ID, and status.
- Select an entry to show **its diagnostics beneath the tree**: type, status,
  position, facing, and age of its last report. Turtles also show available planner
  status/reason and a **Focus** button for the map camera.
  **Double-click a turtle entry** (or press its Focus button) to smoothly pan/zoom
  toward its last reported position over about **0.8 seconds**, preserving the
  viewing direction. Single-click only selects; computer entries do not trigger
  camera focus. Dragging/zooming the map interrupts the animation, and another
  focus request retargets from the current camera pose. This is a one-time focus,
  not automatic camera following as new positions arrive.
  A 3D turtle preview, about **50% larger** than the initial version (84–144 px wide),
  spins beside the information (one revolution in about 30 seconds). It is
  decorative, not the turtle's reported heading. Computers do
  not show this preview. In very narrow sidebars it sits above the information
  instead, so the larger model does not squeeze the text. It pauses when offscreen
  or the page is hidden, and stays
  still when the browser requests reduced motion. The preview shares the existing
  model asset and uses a low-resolution, demand-rendered view capped at 30 updates
  per second; it does not add objects to the world or its statistics.
- Device selection filters the bottom log panel. **All devices** restores combined
  logs and clears the selected-device diagnostics. Selecting a turtle in the 3D
  viewport uses the same selection as the tree and log panel.
- No device is implicitly chosen when the panel opens. If a selected device
  disappears from the current view, the panel says it is no longer available rather
  than displaying stale diagnostics or silently selecting another device.
- During a live-stream outage, entries show **Unknown**, not an inferred current
  Online/Offline state; displayed positions remain last known.

The explorer (header and tree) defaults to **one quarter of the sidebar's usable
height**, with diagnostics using the remaining three quarters, excluding the divider.
Drag the horizontal divider between them to change that split. The focused divider
also supports **Up/Down** (10 px, or 50 px with Shift). **Double-click** it or press
**Home** to restore 25%. The preferred percentage is remembered in browser storage
and scales with sidebar/window resizing; minimum panel sizes prevent either section
from disappearing.

The existing sidebar width/overall layout resize handles remain available. Explorer
and diagnostics have independent scrolling so long device lists or diagnostic
messages do not push other panels out of view. The stacked layout is retained on
narrow screens; very short explorer panes can scroll their header/tree together.

## Keyboard controls

The tree uses a single tab stop with roving focus:

| Key | Action |
| --- | --- |
| Up / Down | Navigate visible rows; focusing a device selects it |
| Right on Devices | Expand the root, or enter its first child if already expanded |
| Left | Return from a device to Devices; collapse when already on the root |
| Home / End | Go to the first/last visible row |
| Enter / Space | Select a device or toggle the root |

The selected device's Focus button and log controls remain separate keyboard targets.

## Access and future scope

Visibility still follows existing ownership, organisation sharing, world, and
dimension rules on the server. The tree introduces no new control permissions and
does not expose filesystem or peripheral information.

Files, attached/network peripherals, and peripheral actions need further planning;
there are no placeholder children implying they already work. A fully interactive
terminal remains separately tracked in [the TODO list](TODO.md).

## Verification

The frontend build/typecheck and existing state tests remain applicable. The
frontend-only browser fixture checks mixed device types, selection, diagnostics,
log filtering, turtle focus, keyboard navigation, live updates, unavailable/empty
states, and mobile layout. It also compares rendered preview images to check real
rotation and reduced-motion stillness, and checks that offscreen previews pause:

```sh
node tests/frontend/device-explorer-smoke.mjs
```

Run with Vite on port 15173 and a separate Chromium instance exposing remote
debugging on port 19222. The fixture uses synthetic devices and does not contact
the backend. The optional authenticated `live-browser-smoke.mjs` also uses the new
tree selection before checking live diagnostics and focus.
