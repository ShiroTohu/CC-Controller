import { Box3, Vector3 } from 'three'
import { explorationRuns } from './explorationRegion'
import type { ExplorationRegion } from './explorationRegion'
import { miningShapeBounds } from './miningGeometry'
import type { MinePoint, MiningDraft } from './mineSelection'
import { gridToWorld } from './miningViewport'

/** Job plans use inclusive block centers; the camera frames their outer faces. */
export function jobBlockBounds(blocks: readonly MinePoint[]): Box3 {
  const bounds = new Box3()
  const point = new Vector3()
  for (const { x, y, z } of blocks) bounds.expandByPoint(point.set(x, y, z))
  return bounds.expandByScalar(0.5)
}

export function pathfindingJobBounds(region: ExplorationRegion | null): Box3 {
  const bounds = new Box3()
  const point = new Vector3()
  if (region && 'boxes' in region) {
    for (const { lower, upper } of region.boxes) {
      bounds.expandByPoint(point.set(lower.x, lower.y, lower.z))
      bounds.expandByPoint(point.set(upper.x, upper.y, upper.z))
    }
  }
  for (const { min_x, max_x, y, z } of explorationRuns(region) ?? []) {
    bounds.expandByPoint(point.set(min_x, y, z))
    bounds.expandByPoint(point.set(max_x, y, z))
  }
  return bounds.expandByScalar(0.5)
}

export function miningDraftBounds(draft: MiningDraft): Box3 {
  const bounds = jobBlockBounds(draft.painted)
  for (const { geometry } of draft.shapes) {
    const shape = miningShapeBounds(geometry)
    if (shape) {
      bounds.expandByPoint(gridToWorld(shape.lower))
      bounds.expandByPoint(gridToWorld(shape.upper))
    }
  }
  return bounds
}
