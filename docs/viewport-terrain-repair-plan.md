# Viewport terrain repair and block property editing

## 1. Restore foliage colors and wood textures

- Use Minecraft Java's plains colors for leaves whose models use a biome tint,
  and keep the family-specific colors for species such as spruce and birch.
  Cover every vanilla leaf family in the supported versions, including newer
  families. Check the vanilla tint rules for each family; preserve seasonal or
  other colors baked into the texture where the model does not use a tint.
- Verify with the resource pack that showed white leaves. The atlas already has
  entries for several affected species, but its grayscale test skips tinting an
  entire tile if any visible pixel is colored. Test near-neutral textures and
  deliberately precolored pack overrides, and preserve leaf cutouts.
- Resolve materials by model family instead of assuming the block ID is a PNG
  name. Vanilla `oak_wood` and `spruce_wood` use the corresponding log **bark**
  texture on all faces. Apply the same lookup to other all-bark and stripped
  wood variants. Logs and stems still use their end grain on the faces along the
  recorded axis. Prefer a pack-provided block-specific texture where available.
- Check the same lookups for stone and wood slabs, stairs, and pressure plates,
  including cases where the base texture name isn't the block ID with its
  suffix removed. Use the matching base material when the pack provides it.

## 2. Render grass, flowers, wheat, torches, and pressure plates

Use the existing chunk mesher, atlas and terrain picking. Extend the shared
plant and partial-block models so these blocks keep recognizable silhouettes in
both Colors and Textures mode.

| Block | Expected viewport behavior |
| --- | --- |
| Grass | Render short grass (including the older `grass` block/texture name) and both halves of tall grass. Use inspected `half` when present and the existing neighboring-half inference for older map records. Check the grass block's green top and tinted side overlay separately. |
| Flowers | Render single flowers as crossed planes and tall flowers with the right top/bottom sprites. Preserve transparent backgrounds and each flower's texture colors. |
| Wheat | Use the crop model and choose `wheat_stage0` through `wheat_stage7` from `age`. Before an inspection, use a visible default crop stage without recording an age. Check that a later inspection updates the crop on screen. |
| Torches | Render standing and wall-mounted models with the matching torch, soul torch, or redstone torch texture. Respect wall facing and redstone lit state when known; use the only viable placement as the display default when there is one. |
| Buttons and similar attachable blocks | Render floor, wall, and ceiling attachments where the block allows them, including button facing and pressed state. Default to the sole viable orientation when the mapped support blocks make it unambiguous. |
| Pressure plates | Render a thin plate on the bottom of the cell with the matching stone, wood, or metal texture. Use the raised shape if the state is unknown and the pressed shape when the recorded `powered` or weighted `power` value calls for it. No facing is needed. |

First confirm that the reported grass and wheat positions are actually in the
map. A missing observation and a mapped block with the wrong mesh are separate
bugs. Compare the original reported scene with a fixture where the block IDs are
known to be present. If growth state is missing during scanner-guided exploration,
include wheat among the nearby blocks worth directly inspecting.

## 3. Display and verify unknown orientations

- **Slabs** use a bottom-half model when `type` is unknown. Recorded `top`,
  `bottom`, and `double` take precedence.
- **Stairs** always use a stair model. Keep any known facing, half, or corner
  shape. For missing fields, use straight, bottom-half stairs and pick a
  pseudo-random cardinal facing from the block ID and coordinates. The same
  block must look the same after a reload or a chunk remesh.
- **Buttons, torches, and similar attachable blocks** use the sole viable
  orientation if the block ID, known state, and Minecraft support rules narrow
  it down to one. An unloaded or unobserved neighbor is not proof of air.
  Re-evaluate when neighboring map data arrives, including across chunk
  boundaries. If several orientations remain possible, or none can be inferred,
  display an unverified model and let the turtle resolve it. Knowing a button's
  attachment face does not necessarily determine its facing.
- Keep defaults and inferred orientations out of the observed state. The block
  inspector distinguishes **Unknown** or **Inferred** from **Verified by turtle**.
  A recorded inspection takes precedence over the display default.
- Inspect relevant blocks **during normal exploration**, as soon as they come
  within one block of the turtle. Use the existing six-neighbor survey when
  exploring without scanner coverage and the targeted checks on scanner-guided
  steps. Cover buttons, torches, slabs, stairs, and other stateful candidates
  in both paths. Prioritize missing or ambiguous properties and save what an
  inspection actually reports even if the viewport already inferred the mount.
  Use nearby inspections on the existing route; no digging, placing, or unsafe
  detours to verify a block. Distant scanner results remain unverified until a
  turtle reaches an adjacent position.

## 4. Edit a specific block from the side panel

- Keep **Block filter** checkboxes working by type. Add a way to expand a type
  to choose a mapped occurrence by coordinates, and let a viewport pick open
  the same details. Select and highlight one block in one world and dimension;
  a type-row action must never edit all matching blocks.
- Show the registry ID, coordinates, and supported properties. Offer valid
  values for common states (slab type, stair facing/half/shape, door open/hinge,
  and so on). Show **Unknown**, **Set manually — awaiting turtle confirmation**,
  or **Verified by turtle** for the relevant fields. Clearing a manual value
  reveals the last verified value if there is one, or returns it to Unknown.
- Store manual values separately from turtle observations. Apply an edit to
  the map immediately. A subsequent direct inspection of that property
  confirms the edit if it agrees, or replaces it with the actual value if it
  differs. Scanner-only updates to the same block type leave this information
  intact; a verified block replacement clears values for the old block.
- Build on the existing scoped block API and section revisions. Enforce
  ownership and validate values on the server; guard against saving over a
  concurrent inspection or replacing a different block at the same position.
  Check live updates, reload and backup/restore. The edit affects the map only
  and is not evidence for turtle navigation or mining decisions.

## 5. API interruption and Geo Scanner upload warning

The local API returned HTTP 200 during the check. On **6 December 2026 at
09:56:25 AEST**, the verified-block-state deployment updated the bind-mounted
backend files, and the Uvicorn serving worker started again in the same second.
The Uvicorn supervisor and PostgreSQL had been running since about 08:55; their
container memory counters showed no OOM kills. The backend runs with `--reload`,
so a deployment-triggered reload is the likely cause if the interruption was
at that time. A reload can drop turtle WebSocket connections mid-run.

Docker denied access to the backend/PostgreSQL logs. If the interruption was at
a different time, match that timestamp and the turtle's disconnect message with
the backend/PostgreSQL logs and container restart records before attributing
it to the same cause. For the always-on turtle setup, plan to make backend
auto-reload a development-only option and apply backend upgrades between runs.
Verify reconnect and resume against an intentional restart of a test deployment.

The server saves exploration progress in PostgreSQL: the turtle's home,
visited/surveyed cells, ordinary block observations, recent scanner coverage,
and the last issued instruction and response. It computes the next route from
that data and issues one step at a time. The complete future path is not stored
as a queue. A server outage can pause movement without deleting exploration
progress. After reconnect, **R** resumes from the turtle's reported position
with a fresh survey. A fresh run clears the old run's temporary scanner coverage
and instruction sequence; committed map observations and visits are retained.

`Geo Scanner upload stopped:` refers to a separate background upload of block
details. Its unsubmitted rows live in turtle memory. The uploader stops on a
non-retryable rejection, or after three failed attempts or invalid replies;
ordinary rate limiting backs off instead. For example, a rejection can mean
the upload belonged to a superseded run, while an unavailable-server message
can follow a reload. The warning on its own does not establish that routing
failed. Compare the reason after the colon and its timestamp with the separate
planner status/reason and server logs. If it recurs, make the upload warning
show the HTTP status or connection error and distinguish it from a planner
pause in the logs.

## Verification and order of work

1. Reproduce with the reported resource pack and a small vanilla-style fixture.
   Fix tint/material resolution first, then add the missing plants, crops,
   fixtures and slab/stair fallbacks using the same assets.
2. Check all supported leaf families, legacy/current grass names, flower halves,
   immature and mature wheat, torch mountings, pressed and raised plates, and
   wood/log/stripped variants. Check sole and ambiguous supports, unknown
   neighbors across chunk boundaries, and in-route turtle confirmation both
   with and without a scanner. Verify picking and live changes in Chromium.
3. Add single-block editing and test Unknown → manual → verified, mismatched
   verification, scanner-only updates, replacement, and edits to shared
   read-only observations.
4. Correlate the turtle interruption with the recorded reload time; treat any
   failure outside that window as a separate investigation. Exercise both a
   failed background scan upload with a healthy planner and a full API outage,
   then verify stored progress is reused on resume.
