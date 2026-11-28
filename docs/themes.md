# Website themes

**Kanagawa Dragon** is the default theme. Open **View → Theme** in the top
toolbar to choose:

- **Kanagawa Dragon** — dark, warm charcoal.
- **Kanagawa Wave** — dark, blue/violet.
- **Kanagawa Lotus** — light.

The menu works before and after login, with keyboard navigation and a checked
current option. Changes apply immediately, without reloading or reconnecting the
world. The chosen theme is saved in this browser (`localStorage['cc-theme-v1']`)
and updates other open tabs. It is not an account-synced preference. Unsupported
stored values fall back to Dragon; blocked storage does not prevent switching
themes for the current tab. OS dark/light preference does not override the default.

Dropdowns use Radix Primitives with rounded panels and pointer arrows back to
their triggers. Menu surfaces, text, highlights, and arrows all follow the
selected Kanagawa palette, including Lotus's light colors.

Themes cover panels, explorer rows and selection, form controls, login/account
settings, portaled menus/tooltips, log colours, and the viewport background, fog,
and grid. Switching does not reset the camera, selected turtle, map data, saved
folders, or exploration progress. Minecraft block/material colours and the
red/green/blue world axes retain their existing meanings.

Palettes come from [rebelot/kanagawa.nvim](https://github.com/rebelot/kanagawa.nvim).
The MIT copyright and license notice is shipped in
`frontend/src/renderer/public/THIRD_PARTY_NOTICES.txt` (also included in builds).
Secondary Lotus text uses its darker ink colour for readable contrast.

## Extending themes

Register a theme ID/name in `frontend/src/renderer/src/lib/theme.ts` and define all
semantic CSS tokens in `frontend/src/renderer/src/assets/themes.css`. The root
`data-theme` attribute controls the palette. Components should use tokens, not
hard-coded UI colours. `useTheme` subscribes to changes without remounting the app;
`useThemeColors` resolves the same CSS colours for the WebGL environment and grid.
The lil-gui controls are styled using its supported colour variables.

Rebuild the frontend after updating. No backend migration, new dependency, or
turtle update is needed for theme support.

Verification: `tests/frontend/theme.test.mjs` covers defaults, validation, storage
failure, cross-tab updates, and foreground/secondary-text contrast. The device
explorer browser check covers all three menu choices, reload persistence,
signed-out availability, themed login controls, and unchanged camera/grid geometry.
