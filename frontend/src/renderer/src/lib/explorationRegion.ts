import {
  boxToMesh,
  extrudeMiningElement,
  mergeMiningRuns,
  miningMeshCuboid,
  miningMeshEdges,
  MINING_GEOMETRY_LIMITS,
  moveMiningFace,
  moveMiningShape,
  scaleMiningShape,
  subdivideMiningCuboid,
  triangulateMiningFaces
} from './miningGeometry.ts'
import type { MiningBox, MiningGeometry, MiningMesh, MiningRun, MiningShape } from './miningGeometry.ts'
import { prepareMiningMesh, wideMeshRuns } from './miningMesh.ts'
import type { MiningViewportEdit } from '../components/MiningViewport'
import { draftCubeBoundsError } from './mineSelection.ts'
import type { MinePoint } from './mineSelection.ts'
import type { ViewportMeshSurface } from './miningViewport'

export type ExactExplorationRegion = { runs: readonly MiningRun[] }
export type ExplorationCube = Pick<MiningBox, 'lower' | 'upper'>
export type ExplorationRegion = ExactExplorationRegion | {
  boxes: readonly ExplorationCube[]
  mesh?: ExactExplorationRegion | null
}
export type AppliedExplorationRegion = {
  region: ExplorationRegion | null
  supports_cube_bounds?: boolean
}

export const EXPLORATION_DRAFT_NAMESPACE = 'exploration'

export function explorationCuboid(geometry: MiningGeometry): MiningBox | undefined {
  return geometry.kind === 'box' ? geometry : miningMeshCuboid(geometry)
}

export function explorationRuns(region: ExplorationRegion | null): readonly MiningRun[] | undefined {
  if (!region) return undefined
  return 'runs' in region ? region.runs : region.mesh?.runs
}

export function explorationDraftRegion(shapes: readonly MiningShape[]): {
  region: ExplorationRegion | null
  error: string
} {
  const boxes: ExplorationCube[] = []
  const meshes: MiningMesh[] = []
  for (const shape of shapes) {
    const cube = explorationCuboid(shape.geometry)
    if (!cube) {
      if (shape.geometry.kind === 'mesh') meshes.push(shape.geometry)
      continue
    }
    const error = draftCubeBoundsError(cube)
    if (error) return { region: null, error }
    boxes.push({ lower: cube.lower, upper: cube.upper })
  }
  let mesh: ExactExplorationRegion | undefined
  if (meshes.length) {
    let budget: number = MINING_GEOMETRY_LIMITS.draftTests
    const runs: MiningRun[] = []
    for (const geometry of meshes) {
      const prepared = prepareMiningMesh(geometry)
      if (prepared.status !== 'valid') return { region: null, error: prepared.error }
      const result = wideMeshRuns(prepared, budget)
      if (!result)
        return { region: null, error: 'This Pathfinding shape is too complex to save as exact runs. Simplify it or divide it between jobs.' }
      if (!result.runs.length) return { region: null, error: 'This shape contains no block centers.' }
      budget -= result.work
      runs.push(...result.runs)
    }
    const exact = mergeMiningRuns(runs)
    if (exact.length > MINING_GEOMETRY_LIMITS.runs)
      return { region: null, error: 'Pathfinding custom shapes support at most 16,384 runs.' }
    mesh = { runs: exact }
  }
  return { region: boxes.length ? { boxes, ...(mesh && { mesh }) } : mesh ?? null, error: '' }
}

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
