# Terrain surface meshing

The map renderer no longer draws six complete faces for every mapped solid block.
It builds **exposed-face, greedy meshes** in 16×16×16 chunks. This is a browser-side
rendering optimization; stored observations, turtle routes, and map limits do not
change. No turtle reinstall or database migration is needed.

## Face removal and merging

1. Group known solid blocks into spatial chunks using floor division, including
   negative coordinates.
2. Check each block's six neighbors, including observations in adjacent chunks.
   Omit a face when its neighboring cell is also a known solid block. Unknown or
   known-air neighbors leave the face exposed. Cave/cavity surfaces are preserved.
3. For each axis, direction, and cell layer, build a 16×16 face mask. Greedily merge
   contiguous, coplanar faces with the **same block name** into rectangles. Different
   materials, holes, and opposite-facing surfaces are never merged together.
4. Emit four position/normal/color vertices and two indexed triangles per rectangle.
   A shared vertex-colored material preserves the previous block-name colors.

Merging stops at chunk boundaries, but internal-face removal crosses them. For
example, two adjacent full chunks omit their shared wall, even though their outer
surfaces remain separate rectangles.

### Example reduction

A completely filled 16×16×16 chunk contains 4,096 blocks:

| Representation | Position vertices | Triangles |
| --- | ---: | ---: |
| Previous full-cube instances (24 vertices/12 triangles each) | 98,304 | 49,152 |
| Greedy outer surface, with empty/unknown neighbors | 24 | 12 |

This is a dense, single-material best case—not a universal reduction ratio.
Scattered blocks, checkerboard materials, and irregular surfaces merge less well.
Each known block remains in the map even when its geometry is completely hidden.

## Live updates and selection

Telemetry is still batched at up to 10 Hz. A changed chunk and its six immediate
occupied neighbor chunks are invalidated; unchanged chunks reuse their geometry.
Neighbor invalidation handles additions, removals, newly exposed faces, and chunk
boundaries. Replaced geometry is disposed; all terrain chunks share one material.
Initial snapshots still require building the visible dataset's chunk meshes.

Merged rectangles do **not** turn multiple blocks into one selectable object. Hover
picking transforms the hit into mesh-local coordinates, moves just inside the hit
face, and looks up that exact cell. The outline/name still refer to one block;
turtle bodies still occlude blocks behind them. Parent transforms and negative
coordinates are covered by tests.

## Footer statistics

- **Blocks:** mapped solid cells intersecting the camera frustum, including cells
  hidden behind other blocks. This is not an occlusion query.
- **Vertices:** actual geometry position entries for terrain chunks and turtle
  meshes intersecting the view—not the former full-cube estimate. A partially
  visible chunk contributes its entire mesh's position count. Indexed triangle
  references are not counted as additional vertices.
- Helpers such as the grid, hover outline, and compass remain excluded.

Consequently, block counts may remain high while vertices drop dramatically.
Neither counter alone measures GPU time or guarantees the absence of UI stalls.

## Current assumptions and limits

The current map visualization treats every non-air block as an **opaque, full-size,
color-only voxel**, including blocks whose in-game shapes/transparency differ.
This preserves the existing visual model; it is not Minecraft's block-model renderer.
Future transparent materials, textures, per-face lighting, or partial blocks require
an explicit occlusion/merge policy. Block names are currently the material boundary;
orientation does not change the existing color-only appearance.

Meshing reduces geometry and draw work, but initial snapshots, CPU meshing, live
state processing, hover queries, and statistics still have costs. It does not limit
the total map loaded by the browser or prove the cause of every intermittent freeze.
If stalls persist, capture a browser Performance profile during the actual stall.

## Verification

From the repository root:

```sh
node --experimental-strip-types --test tests/frontend/*.test.mjs
```

Tests cover dense-chunk reduction, material boundaries, cavities, outward winding,
surface area against a naive exposed-face reference, negative coordinates,
cross-chunk edits, exact merged-face picking, and updated vertex statistics.

The optional frontend-only 50,000-block browser stress fixture also exercises live
geometry reuse, backlog recovery, and authorization reset:

```sh
node tests/frontend/live-map-stress.mjs
```

Start Vite on port 15173 and a separate Chromium instance with remote debugging on
19222 first. The fixture uses synthetic telemetry and does not contact the backend.
