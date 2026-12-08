import {
  boxToMesh,
  extrudeMiningElement,
  miningMeshEdges,
  moveMiningFace,
  moveMiningShape,
  scaleMiningShape,
  subdivideMiningCuboid,
  triangulateMiningFaces
} from './miningGeometry.ts'
import type { MiningGeometry, MiningRun } from './miningGeometry.ts'
import type { MiningViewportEdit } from '../components/MiningViewport'
import type { MinePoint } from './mineSelection.ts'
import type { ViewportMeshSurface } from './miningViewport'

export type ExplorationRegion = { runs: MiningRun[] }
export const EXPLORATION_DRAFT_NAMESPACE = 'exploration'

export function explorationSurface(geometry: MiningGeometry): ViewportMeshSurface {
  const mesh = geometry.kind === 'box' ? boxToMesh(geometry) : geometry
  return { mesh, edges: miningMeshEdges(mesh), faces: triangulateMiningFaces(mesh) }
}

/** Same geometry operations as Mining, not a parallel approximate cube editor. */
export function editExplorationGeometry(
  geometry: MiningGeometry,
  edit: MiningViewportEdit
): MiningGeometry | undefined {
  switch (edit.kind) {
    case 'loop-cut':
      return subdivideMiningCuboid(geometry, edit.axis, edit.cuts)
    case 'move-shape':
      return moveMiningShape(geometry, edit.displacement)
    case 'scale-shape':
      return scaleMiningShape(geometry, edit.factor, edit.axis, edit.excludeAxis)
    case 'move': {
      const result = moveMiningFace(geometry, edit.face, edit.displacement)
      return result.ok ? result.geometry : undefined
    }
    case 'extrude': {
      const result = extrudeMiningElement(geometry, { kind: 'face', index: edit.face }, edit.displacement)
      return result.ok ? result.geometry : undefined
    }
  }
}

export function fillBounds(seed: MinePoint, radius = 8): {
  seed: MinePoint; lower: MinePoint; upper: MinePoint
} {
  return {
    seed: { x: seed.x, y: seed.y, z: seed.z },
    lower: { x: Math.max(-30000000, seed.x - radius), y: Math.max(-64, seed.y - radius), z: Math.max(-30000000, seed.z - radius) },
    upper: { x: Math.min(30000000, seed.x + radius), y: Math.min(319, seed.y + radius), z: Math.min(30000000, seed.z + radius) }
  }
}
