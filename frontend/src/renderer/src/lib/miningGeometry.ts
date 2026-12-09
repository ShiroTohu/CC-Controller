import {
  MINE_AXES,
  MINE_BOUNDS,
  MINE_LIMITS,
  draftCubeBoundsError,
  validMinePoint
} from './mineSelection.ts'
import type { MinePoint } from './mineSelection.ts'
import { meshFaceTriangles, prepareMiningMesh, meshRuns } from './miningMesh.ts'

export interface MiningRun {
  y: number
  z: number
  min_x: number
  max_x: number
}

export type MiningAxis = (typeof MINE_AXES)[number]
export type MiningEdge = [number, number]
export type MiningTriangle = [number, number, number]

export interface MiningBox {
  kind: 'box'
  lower: MinePoint
  upper: MinePoint
}

export interface MiningFace {
  vertices: number[]
  /** Explicit surface retained when an edit bends this boundary. */
  triangles?: MiningTriangle[]
}

export interface MiningMesh {
  kind: 'mesh'
  vertices: MinePoint[]
  faces: MiningFace[]
  wires?: MiningEdge[]
}

export type MiningGeometry = MiningBox | MiningMesh
export interface MiningShape {
  id: string
  geometry: MiningGeometry
  block_types: string[] | null
}

export const MINING_GEOMETRY_LIMITS = {
  shapes: MINE_LIMITS.cubes,
  vertices: 128,
  triangles: 256,
  candidateCells: 65_536,
  draftTests: 4_194_304,
  areaCells: 65_536,
  runs: 16_384
}

export type MiningElement =
  | { kind: 'face'; index: number }
  | { kind: 'edge'; vertices: MiningEdge }
  | { kind: 'vertex'; index: number }

export type MiningGeometryEdit =
  | { ok: true; geometry: MiningMesh; incomplete: boolean }
  | { ok: false; error: string }

export type MiningGeometryResult =
  | {
      status: 'valid'
      byShapeId: ReadonlyMap<string, readonly MiningRun[]>
      unionRuns: MiningRun[]
      areaRuns: MiningRun[]
      volume: number
      mineError: string
      areaError: string
      sourceShapes: readonly MiningShape[]
      sourceKeep: readonly MinePoint[]
    }
  | { status: 'invalid' | 'incomplete' | 'oversized'; error: string; shapeId?: string }

export function validGridVertex(point: MinePoint): boolean {
  return MINE_AXES.every(
    (axis) =>
      Number.isInteger(point[axis]) &&
      point[axis] >= MINE_BOUNDS[axis].min &&
      point[axis] <= MINE_BOUNDS[axis].max + 1
  )
}

function boxVolume(box: MiningBox): number {
  return MINE_AXES.reduce((volume, axis) => volume * (box.upper[axis] - box.lower[axis] + 1), 1)
}

export function boxToMesh({ lower, upper }: MiningBox): MiningMesh {
  const { x, y, z } = lower
  const right = upper.x + 1
  const top = upper.y + 1
  const back = upper.z + 1
  return {
    kind: 'mesh',
    vertices: [
      { x, y, z },
      { x: right, y, z },
      { x: right, y: top, z },
      { x, y: top, z },
      { x, y, z: back },
      { x: right, y, z: back },
      { x: right, y: top, z: back },
      { x, y: top, z: back }
    ],
    faces: [
      [3, 2, 1, 0],
      [4, 5, 6, 7],
      [0, 1, 5, 4],
      [1, 2, 6, 5],
      [2, 3, 7, 6],
      [3, 0, 4, 7]
    ].map((vertices) => ({ vertices }))
  }
}

/** Bounds in grid-vertex coordinates, where a block's upper boundary is inclusive cell + 1. */
export function miningShapeBounds(
  geometry: MiningGeometry
): { lower: MinePoint; upper: MinePoint } | undefined {
  if (geometry.kind === 'box') {
    const { x, y, z } = geometry.upper
    return { lower: geometry.lower, upper: { x: x + 1, y: y + 1, z: z + 1 } }
  }
  return gridBounds(geometry.vertices)
}

function gridBounds(
  vertices: readonly MinePoint[]
): { lower: MinePoint; upper: MinePoint } | undefined {
  const first = vertices[0]
  if (!first) return undefined
  const lower = { ...first }
  const upper = { ...first }
  for (const vertex of vertices) {
    for (const axis of MINE_AXES) {
      lower[axis] = Math.min(lower[axis], vertex[axis])
      upper[axis] = Math.max(upper[axis], vertex[axis])
    }
  }
  return { lower, upper }
}

export function moveMiningShape(
  geometry: MiningGeometry,
  displacement: MinePoint
): MiningGeometry | undefined {
  if (!MINE_AXES.every((axis) => Number.isSafeInteger(displacement[axis]))) return undefined
  const move = ({ x, y, z }: MinePoint): MinePoint => ({
    x: x + displacement.x,
    y: y + displacement.y,
    z: z + displacement.z
  })
  if (geometry.kind === 'box') {
    const moved = { ...geometry, lower: move(geometry.lower), upper: move(geometry.upper) }
    return draftCubeBoundsError(moved) ? undefined : moved
  }
  const vertices = geometry.vertices.map(move)
  return vertices.every(validGridVertex) ? { ...geometry, vertices } : undefined
}

export function geometryBoxRuns(box: MiningBox): MiningRun[] {
  const error = draftCubeBoundsError(box)
  if (error) throw new RangeError(error)
  if (boxVolume(box) > MINING_GEOMETRY_LIMITS.areaCells)
    throw new RangeError('A box can cover at most 65,536 cells for region review.')
  const runs: MiningRun[] = []
  for (let y = box.lower.y; y <= box.upper.y; y++)
    for (let z = box.lower.z; z <= box.upper.z; z++)
      runs.push({ y, z, min_x: box.lower.x, max_x: box.upper.x })
  return runs
}

export function miningRunVolume(runs: readonly MiningRun[]): number {
  return runs.reduce((volume, run) => volume + run.max_x - run.min_x + 1, 0)
}

/** Coalesce matching intervals across Z and Y, without filling gaps. */
export function miningRunBoxes(runs: readonly MiningRun[]): MiningBox[] {
  const slabs: MiningBox[] = []
  const byRun = new Map<string, MiningBox>()
  for (const { y, z, min_x, max_x } of runs) {
    const key = `${y}:${min_x}:${max_x}`
    const previous = byRun.get(key)
    if (previous?.upper.z === z - 1) {
      previous.upper.z = z
    } else {
      const slab: MiningBox = {
        kind: 'box',
        lower: { x: min_x, y, z },
        upper: { x: max_x, y, z }
      }
      slabs.push(slab)
      byRun.set(key, slab)
    }
  }
  const boxes: MiningBox[] = []
  const bySlab = new Map<string, MiningBox>()
  for (const slab of slabs) {
    const { lower, upper } = slab
    const key = `${lower.x}:${upper.x}:${lower.z}:${upper.z}`
    const previous = bySlab.get(key)
    if (previous?.upper.y === lower.y - 1) {
      previous.upper.y = lower.y
    } else {
      boxes.push(slab)
      bySlab.set(key, slab)
    }
  }
  return boxes
}

function compareRuns(a: MiningRun, b: MiningRun): number {
  return a.y - b.y || a.z - b.z || a.min_x - b.min_x
}

/** Merge bounded inputs produced by the geometry builders. Does not expand cells. */
export function mergeMiningRuns(runs: readonly MiningRun[]): MiningRun[] {
  const merged: MiningRun[] = []
  for (const run of [...runs].sort(compareRuns)) {
    const last = merged.at(-1)
    if (last && last.y === run.y && last.z === run.z && last.max_x + 1 >= run.min_x)
      last.max_x = Math.max(last.max_x, run.max_x)
    else merged.push({ ...run })
  }
  return merged
}

/** Subtract exact coordinates from canonical runs, without expanding them. */
export function subtractMiningPoints(
  runs: readonly MiningRun[],
  points: readonly MinePoint[]
): MiningRun[] {
  const kept = points.map(({ x, y, z }) => ({ y, z, min_x: x, max_x: x })).sort(compareRuns)
  const remaining: MiningRun[] = []
  let index = 0
  for (const run of runs) {
    let start = run.min_x
    while (index < kept.length && compareRuns(kept[index], { ...run, min_x: start }) < 0) index++
    while (index < kept.length) {
      const point = kept[index]
      if (point.y !== run.y || point.z !== run.z || point.min_x > run.max_x) break
      if (point.min_x > start) remaining.push({ ...run, min_x: start, max_x: point.min_x - 1 })
      start = point.min_x + 1
      do index++
      while (index < kept.length && compareRuns(kept[index], point) === 0)
    }
    if (start <= run.max_x) remaining.push({ ...run, min_x: start })
  }
  return remaining
}

export function validateMiningGeometry(
  shapes: readonly MiningShape[],
  keep: readonly MinePoint[] = []
): MiningGeometryResult {
  if (shapes.length > MINING_GEOMETRY_LIMITS.shapes)
    return { status: 'invalid', error: 'Use at most 32 mining shapes.' }
  if (keep.length > MINE_LIMITS.points || keep.some((point) => !validMinePoint(point)))
    return { status: 'invalid', error: 'Use at most 256 valid Keep coordinates.' }

  const ids = new Set<string>()
  const prepared: (
    | { id: string; box: MiningBox }
    | { id: string; mesh: Extract<ReturnType<typeof prepareMiningMesh>, { status: 'valid' }> }
  )[] = []
  let incomplete: MiningGeometryResult | undefined
  let oversized: MiningGeometryResult | undefined
  let budget: number = MINING_GEOMETRY_LIMITS.draftTests
  for (const { id, geometry } of shapes) {
    if (!id || ids.has(id)) return { status: 'invalid', error: 'Mining shape IDs must be unique.' }
    ids.add(id)
    if (geometry.kind === 'box') {
      const error = draftCubeBoundsError(geometry)
      if (error) return { status: 'invalid', shapeId: id, error }
      if (boxVolume(geometry) > MINING_GEOMETRY_LIMITS.areaCells) {
        oversized ??= {
          status: 'oversized',
          shapeId: id,
          error: 'This box is too large to review (65,536 cells maximum).'
        }
      }
      prepared.push({ id, box: geometry })
    } else {
      const mesh = prepareMiningMesh(geometry)
      if (mesh.status === 'invalid') return { status: 'invalid', shapeId: id, error: mesh.error }
      budget -= mesh.work
      if (mesh.status === 'incomplete')
        incomplete ??= { status: 'incomplete', shapeId: id, error: mesh.error }
      else {
        const tooManyCells = mesh.bounds.candidates > MINING_GEOMETRY_LIMITS.candidateCells
        if (tooManyCells || budget < 0) {
          oversized ??= {
            status: 'oversized',
            shapeId: id,
            error: tooManyCells
              ? 'This shape exceeds 65,536 candidate cells. Scale it down to review.'
              : 'Custom shapes exceed the draft voxelization complexity limit. Scale them down to review.'
          }
        }
        prepared.push({ id, mesh })
      }
    }
  }
  if (incomplete) return incomplete
  if (oversized) return oversized

  const byShapeId = new Map<string, readonly MiningRun[]>()
  let unionRuns: MiningRun[] = []
  let customRuns = 0
  let volume = 0
  for (const shape of prepared) {
    const runs = 'box' in shape ? geometryBoxRuns(shape.box) : meshRuns(shape.mesh)
    if (!runs.length)
      return {
        status: 'invalid',
        shapeId: shape.id,
        error: 'This shape contains no block centers.'
      }
    if ('mesh' in shape) customRuns += runs.length
    byShapeId.set(shape.id, runs)
    unionRuns = mergeMiningRuns([...unionRuns, ...runs])
    volume = miningRunVolume(unionRuns)
    if (volume > MINING_GEOMETRY_LIMITS.areaCells)
      return {
        status: 'oversized',
        error: 'Combined shapes can cover at most 65,536 cells for review.'
      }
  }
  const areaRuns = keep.length ? subtractMiningPoints(unionRuns, keep) : unionRuns
  const mineError =
    volume > MINE_LIMITS.volume
      ? 'Combined shapes can cover at most 16,384 cells for Mine.'
      : customRuns > MINING_GEOMETRY_LIMITS.runs
        ? 'Mine supports at most 16,384 custom shape runs.'
        : ''
  const areaError = !areaRuns.length
    ? 'Add a shape with at least one cell that isn’t kept.'
    : areaRuns.length > MINING_GEOMETRY_LIMITS.runs
      ? 'Search and Quarry support at most 16,384 runs.'
      : ''
  return {
    status: 'valid',
    byShapeId,
    unionRuns,
    areaRuns,
    volume,
    mineError,
    areaError,
    sourceShapes: shapes,
    sourceKeep: keep
  }
}

export function miningEdgeKey([a, b]: MiningEdge): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`
}

/** Edges belonging to only one face, plus loose wires from older editors. */
export function miningOpenEdges(mesh: MiningMesh): MiningEdge[] {
  return [...miningFaceBoundaryEdges(mesh), ...(mesh.wires ?? [])]
}

export function miningFaceBoundaryEdges(mesh: MiningMesh): MiningEdge[] {
  const boundary = new Map<string, MiningEdge>()
  for (const face of mesh.faces) {
    for (const [index, a] of face.vertices.entries()) {
      const edge: MiningEdge = [a, face.vertices[(index + 1) % face.vertices.length]]
      const key = miningEdgeKey(edge)
      if (!boundary.delete(key)) boundary.set(key, edge)
    }
  }
  return [...boundary.values()]
}

type BoxGrid = Record<MiningAxis, number[]>

function cuboidGrid(geometry: MiningGeometry): BoxGrid | undefined {
  if (geometry.kind === 'box' && draftCubeBoundsError(geometry)) return undefined
  const mesh = geometry.kind === 'box' ? boxToMesh(geometry) : geometry
  if (!mesh.faces.length || miningOpenEdges(mesh).length) return undefined
  const values = (axis: MiningAxis): number[] =>
    [...new Set(mesh.vertices.map((point) => point[axis]))].sort((a, b) => a - b)
  const grid = { x: values('x'), y: values('y'), z: values('z') }
  if (MINE_AXES.some((axis) => grid[axis].length < 2)) return undefined
  const [x, y, z] = MINE_AXES.map((axis) => grid[axis].length - 1)
  if (mesh.faces.length !== 2 * (x * y + y * z + x * z)) return undefined
  const tiles = new Set<string>()
  for (const { vertices } of mesh.faces) {
    if (vertices.length !== 4) return undefined
    const points = vertices.map((id) => mesh.vertices[id])
    if (points.some((point) => !point)) return undefined
    const fixed = MINE_AXES.find((axis) => points.every((point) => point[axis] === points[0][axis]))
    if (!fixed) return undefined
    const level = points[0][fixed]
    if (level !== grid[fixed][0] && level !== grid[fixed].at(-1)) return undefined
    const indices: number[] = []
    for (const axis of MINE_AXES.filter((axis) => axis !== fixed)) {
      const low = Math.min(...points.map((point) => point[axis]))
      const index = grid[axis].indexOf(low)
      if (grid[axis][index + 1] !== Math.max(...points.map((point) => point[axis])))
        return undefined
      indices.push(index)
    }
    const key = `${fixed}:${level}:${indices.join(':')}`
    if (tiles.has(key)) return undefined
    tiles.add(key)
  }
  return grid
}

/** Recover a cuboid's exact voxel bounds after edits that leave its shell rectangular. */
export function miningMeshCuboid(mesh: MiningMesh): MiningBox | undefined {
  const grid = cuboidGrid(mesh)
  if (!grid || prepareMiningMesh(mesh).status !== 'valid') return undefined
  const { x, y, z } = grid
  return {
    kind: 'box',
    lower: { x: x[0], y: y[0], z: z[0] },
    upper: { x: x.at(-1)! - 1, y: y.at(-1)! - 1, z: z.at(-1)! - 1 }
  }
}

function availableGridCuts(grid: BoxGrid, axis: MiningAxis): number {
  const values = grid[axis]
  const [u, v] = MINE_AXES.filter((other) => other !== axis).map((other) => grid[other].length - 1)
  // A rectangular grid shell has two more vertices than quads.
  // The review budget limits voxelization, not edits to oversized drafts.
  const quads = Math.min(MINING_GEOMETRY_LIMITS.vertices - 2, MINING_GEOMETRY_LIMITS.triangles / 2)
  return Math.max(
    0,
    Math.min(
      values.at(-1)! - values[0] + 1 - values.length,
      Math.floor((quads / 2 - u * v) / (u + v)) - (values.length - 1)
    )
  )
}

export function loopCutLimit(geometry: MiningGeometry, axis: MiningAxis): number {
  const grid = cuboidGrid(geometry)
  return grid ? availableGridCuts(grid, axis) : 0
}

/** Subdivide a cuboid's shell, sharing vertices across seams and adding no internal faces. */
export function subdivideMiningCuboid(
  geometry: MiningGeometry,
  axis: MiningAxis,
  cuts: number
): MiningMesh | undefined {
  const grid = cuboidGrid(geometry)
  if (!grid || !Number.isInteger(cuts) || cuts < 1 || cuts > availableGridCuts(grid, axis))
    return undefined
  for (let i = 0; i < cuts; i++) {
    const values = grid[axis]
    let widest = 1
    for (let j = 2; j < values.length; j++)
      if (values[j] - values[j - 1] > values[widest] - values[widest - 1]) widest = j
    values.splice(widest, 0, Math.floor((values[widest - 1] + values[widest]) / 2))
  }
  const vertices: MinePoint[] = []
  const ids = new Map<string, number>()
  const faces: MiningFace[] = []
  for (const fixed of MINE_AXES) {
    const [u, v] = MINE_AXES.filter((other) => other !== fixed)
    for (const [side, level] of [grid[fixed][0], grid[fixed].at(-1)!].entries()) {
      const forward = !!side === (fixed !== 'y')
      for (let i = 1; i < grid[u].length; i++) {
        for (let j = 1; j < grid[v].length; j++) {
          const corners = [
            [i - 1, j - 1],
            [i, j - 1],
            [i, j],
            [i - 1, j]
          ]
          const indices = corners.map(([a, b]) => {
            const point = { x: 0, y: 0, z: 0 }
            point[fixed] = level
            point[u] = grid[u][a]
            point[v] = grid[v][b]
            const key = `${point.x},${point.y},${point.z}`
            const existing = ids.get(key)
            if (existing !== undefined) return existing
            const id = vertices.push(point) - 1
            ids.set(key, id)
            return id
          })
          faces.push({ vertices: forward ? indices : indices.reverse() })
        }
      }
    }
  }
  return { kind: 'mesh', vertices, faces }
}

export function miningMeshEdges(mesh: MiningMesh): MiningEdge[] {
  const edges = new Map<string, MiningEdge>()
  for (const face of mesh.faces) {
    for (const [index, a] of face.vertices.entries()) {
      const edge: MiningEdge = [a, face.vertices[(index + 1) % face.vertices.length]]
      if (!edges.has(miningEdgeKey(edge))) edges.set(miningEdgeKey(edge), edge)
    }
  }
  for (const edge of mesh.wires ?? []) edges.set(miningEdgeKey(edge), edge)
  return [...edges.values()]
}

export function miningMeshTriangles(geometry: MiningGeometry): MiningTriangle[] {
  return triangulateMiningFaces(geometry).flat()
}

export function triangulateMiningFaces(geometry: MiningGeometry): MiningTriangle[][] {
  return meshFaceTriangles(geometry.kind === 'box' ? boxToMesh(geometry) : geometry)
}

function finishEdit(geometry: MiningMesh): MiningGeometryEdit {
  const result = prepareMiningMesh(geometry)
  return result.status === 'invalid'
    ? { ok: false, error: result.error }
    : {
        ok: true,
        geometry: {
          ...geometry,
          faces: geometry.faces.map((face, index) => ({ ...face, triangles: result.faces[index] }))
        },
        incomplete: result.status === 'incomplete'
      }
}

function scaledGrid(
  bounds: { lower: MinePoint; upper: MinePoint },
  factor: number,
  constrainedAxis?: MiningAxis,
  excludeAxis = false
): { lower: MinePoint; upper: MinePoint; point: (vertex: MinePoint) => MinePoint } | undefined {
  if (!Number.isFinite(factor) || factor <= 0) return undefined
  const lower = { ...bounds.lower }
  const upper = { ...bounds.upper }
  for (const axis of MINE_AXES) {
    const size = upper[axis] - lower[axis]
    if (!size || (constrainedAxis && (axis === constrainedAxis) === excludeAxis)) continue
    const nextSize = Math.max(1, Math.round(size * factor))
    lower[axis] += Math.round((size - nextSize) / 2)
    upper[axis] = lower[axis] + nextSize
  }
  if (!validGridVertex(lower) || !validGridVertex(upper)) return undefined
  const point = (vertex: MinePoint): MinePoint => {
    const next = { ...vertex }
    for (const axis of MINE_AXES) {
      const size = bounds.upper[axis] - bounds.lower[axis]
      if (size) {
        const fraction = (vertex[axis] - bounds.lower[axis]) / size
        next[axis] = lower[axis] + Math.round(fraction * (upper[axis] - lower[axis]))
      }
    }
    return next
  }
  return { lower, upper, point }
}

export function scaleMiningShape(
  geometry: MiningGeometry,
  factor: number,
  axis?: MiningAxis,
  excludeAxis = false
): MiningGeometry | undefined {
  if (!Number.isFinite(factor) || factor <= 0) return undefined
  const bounds = miningShapeBounds(geometry)
  if (!bounds) return undefined
  const scaled = scaledGrid(bounds, factor, axis, excludeAxis)
  if (!scaled) return undefined
  const { lower, upper, point } = scaled
  if (
    MINE_AXES.every(
      (axis) => lower[axis] === bounds.lower[axis] && upper[axis] === bounds.upper[axis]
    )
  )
    return geometry
  if (geometry.kind === 'box') {
    return { ...geometry, lower, upper: { x: upper.x - 1, y: upper.y - 1, z: upper.z - 1 } }
  }
  const vertices = geometry.vertices.map(point)
  // Keep the checked triangulation even if rounding bends an originally planar face.
  const triangles = triangulateMiningFaces(geometry)
  const faces = geometry.faces.map((face, index) => ({ ...face, triangles: triangles[index] }))
  const result = finishEdit({ ...geometry, vertices, faces })
  return result.ok ? result.geometry : undefined
}

/** Keep the face count and connectivity, including checked diagonals of adjoining faces. */
export function moveMiningFace(
  geometry: MiningGeometry,
  index: number,
  displacement: MinePoint
): MiningGeometryEdit {
  const mesh = geometry.kind === 'box' ? boxToMesh(geometry) : geometry
  const selected = mesh.faces[index]
  const error = {
    ok: false as const,
    error: 'That move would collapse or invert part of the shape.'
  }
  if (!selected || !MINE_AXES.every((axis) => Number.isInteger(displacement[axis]))) return error
  const moving = new Set(selected.vertices)
  const vertices = mesh.vertices.map((point, id) =>
    moving.has(id)
      ? { x: point.x + displacement.x, y: point.y + displacement.y, z: point.z + displacement.z }
      : point
  )
  return finishFaceTransform(mesh, vertices)
}

function finishFaceTransform(mesh: MiningMesh, vertices: MinePoint[]): MiningGeometryEdit {
  const error = {
    ok: false as const,
    error: 'That transform would collapse or invert part of the shape.'
  }
  const triangles = triangulateMiningFaces(mesh)
  if (triangles.length !== mesh.faces.length || triangles.some((face) => !face.length)) return error
  const normal = (points: MinePoint[], [a, b, c]: MiningTriangle): MinePoint => {
    const p = points[a],
      q = points[b],
      r = points[c]
    return {
      x: (q.y - p.y) * (r.z - p.z) - (q.z - p.z) * (r.y - p.y),
      y: (q.z - p.z) * (r.x - p.x) - (q.x - p.x) * (r.z - p.z),
      z: (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
    }
  }
  for (const triangle of triangles.flat()) {
    const before = normal(mesh.vertices, triangle)
    const after = normal(vertices, triangle)
    if (MINE_AXES.reduce((dot, axis) => dot + before[axis] * after[axis], 0) <= 0) return error
  }
  return finishEdit({
    ...mesh,
    vertices,
    faces: mesh.faces.map((face, i) => ({ ...face, triangles: triangles[i] }))
  })
}

export function closeMiningBoundary(mesh: MiningMesh): MiningGeometryEdit {
  const edges = miningFaceBoundaryEdges(mesh)
  const next = new Map<number, number[]>()
  const incoming = new Map<number, number>()
  for (const [from, to] of edges) {
    next.set(from, [...(next.get(from) ?? []), to])
    incoming.set(to, (incoming.get(to) ?? 0) + 1)
  }
  const visited = new Set<number>()
  for (const start of next.keys()) {
    const ring: number[] = []
    let vertex = start
    while (!visited.has(vertex) && next.get(vertex)?.length === 1 && incoming.get(vertex) === 1) {
      visited.add(vertex)
      ring.push(vertex)
      vertex = next.get(vertex)![0]
    }
    if (vertex !== start || ring.length < 3) continue
    const filled = fillMiningFace(mesh, ring)
    if (filled.ok) return filled
  }
  return { ok: false, error: 'This shape has no simple planar hole that can be filled.' }
}

/** Drop wire-only vertices and edges without changing the checked surface. */
export function removeLooseMiningWires(mesh: MiningMesh): MiningGeometryEdit {
  const used = new Set(mesh.faces.flatMap((face) => face.vertices))
  const ids = new Map<number, number>()
  const vertices = mesh.vertices.filter((_, id) => {
    if (!used.has(id)) return false
    ids.set(id, ids.size)
    return true
  })
  return finishEdit({
    kind: 'mesh',
    vertices,
    faces: mesh.faces.map((face) => ({
      vertices: face.vertices.map((id) => ids.get(id)!),
      triangles: face.triangles?.map(([a, b, c]) => [ids.get(a)!, ids.get(b)!, ids.get(c)!])
    }))
  })
}

/** Produce disposable geometry for drag previews. Validate it only on commit. */
export function previewMiningExtrusion(
  geometry: MiningGeometry,
  element: MiningElement,
  displacement: MinePoint,
  preparedTriangles?: readonly MiningTriangle[][]
): MiningMesh | undefined {
  const mesh = geometry.kind === 'box' ? boxToMesh(geometry) : geometry
  if (!MINE_AXES.every((axis) => Number.isFinite(displacement[axis]))) return undefined
  const dx = Math.round(displacement.x) || 0
  const dy = Math.round(displacement.y) || 0
  const dz = Math.round(displacement.z) || 0
  if (!(dx || dy || dz)) return undefined
  const move = ({ x, y, z }: MinePoint): MinePoint => ({ x: x + dx, y: y + dy, z: z + dz })
  if (element.kind === 'vertex') {
    if (!mesh.vertices[element.index] || mesh.vertices.length >= MINING_GEOMETRY_LIMITS.vertices)
      return undefined
    return {
      ...mesh,
      vertices: [...mesh.vertices, move(mesh.vertices[element.index])],
      wires: [...(mesh.wires ?? []), [element.index, mesh.vertices.length]]
    }
  }
  if (element.kind === 'edge') {
    const [a, b] = element.vertices
    if (!miningMeshEdges(mesh).some((edge) => miningEdgeKey(edge) === miningEdgeKey([a, b])))
      return undefined
    const prepared = preparedTriangles ?? triangulateMiningFaces(mesh)
    if (prepared.length !== mesh.faces.length || prepared.some((triangles) => !triangles.length))
      return undefined
    return {
      ...mesh,
      vertices: mesh.vertices.map((point, index) =>
        index === a || index === b ? move(point) : point
      ),
      faces: mesh.faces.map((face, index) =>
        face.vertices.length > 3 && (face.vertices.includes(a) || face.vertices.includes(b))
          ? { ...face, triangles: prepared[index] }
          : face
      )
    }
  }
  const face = mesh.faces[element.index]
  if (!face || mesh.vertices.length + face.vertices.length > MINING_GEOMETRY_LIMITS.vertices)
    return undefined
  const cap = face.vertices.map((_, index) => mesh.vertices.length + index)
  const sides = face.vertices.map((a, index) => {
    const next = (index + 1) % cap.length
    return { vertices: [a, face.vertices[next], cap[next], cap[index]] }
  })
  return {
    ...mesh,
    vertices: [...mesh.vertices, ...face.vertices.map((id) => move(mesh.vertices[id]))],
    faces: [
      ...mesh.faces.map((old, index) =>
        index === element.index
          ? {
              vertices: cap,
              triangles: face.triangles?.map(
                (triangle): MiningTriangle =>
                  triangle.map((vertex) => cap[face.vertices.indexOf(vertex)]) as MiningTriangle
              )
            }
          : old
      ),
      ...sides
    ]
  }
}

export function extrudeMiningElement(
  geometry: MiningGeometry,
  element: MiningElement,
  displacement: MinePoint
): MiningGeometryEdit {
  const mesh = previewMiningExtrusion(geometry, element, displacement)
  return mesh
    ? finishEdit(mesh)
    : {
        ok: false,
        error: 'Select one element and move it at least one grid step within the shape limits.'
      }
}

export function fillMiningFace(
  geometry: MiningGeometry,
  vertices: readonly number[]
): MiningGeometryEdit {
  const mesh = geometry.kind === 'box' ? boxToMesh(geometry) : geometry
  if (vertices.length < 3 || vertices.length > MINING_GEOMETRY_LIMITS.vertices)
    return { ok: false, error: 'Select at least three boundary vertices in order.' }
  const edges = new Set(
    vertices.map((a, index) => miningEdgeKey([a, vertices[(index + 1) % vertices.length]]))
  )
  // Keep the picked order around the boundary; reverse winding if needed to
  // close against existing faces without reversing the entire shell.
  const reverse = mesh.faces.some((face) =>
    face.vertices.some((a, index) => {
      const selectedIndex = vertices.indexOf(a)
      return (
        selectedIndex >= 0 &&
        vertices[(selectedIndex + 1) % vertices.length] ===
          face.vertices[(index + 1) % face.vertices.length]
      )
    })
  )
  return finishEdit({
    ...mesh,
    faces: [...mesh.faces, { vertices: reverse ? [...vertices].reverse() : [...vertices] }],
    wires: mesh.wires?.filter((edge) => !edges.has(miningEdgeKey(edge)))
  })
}

export function removeMiningWireTip(mesh: MiningMesh, vertex: number): MiningGeometryEdit {
  const wires = mesh.wires ?? []
  if (
    mesh.faces.some((face) => face.vertices.includes(vertex)) ||
    wires.filter((edge) => edge.includes(vertex)).length !== 1
  )
    return { ok: false, error: 'Select the loose tip of a wire.' }
  return finishEdit({
    ...mesh,
    vertices: mesh.vertices.filter((_, index) => index !== vertex),
    faces: mesh.faces.map((face) => ({
      vertices: face.vertices.map((index) => (index > vertex ? index - 1 : index)),
      triangles: face.triangles?.map(([a, b, c]) => [
        a > vertex ? a - 1 : a,
        b > vertex ? b - 1 : b,
        c > vertex ? c - 1 : c
      ])
    })),
    wires: wires
      .filter((edge) => !edge.includes(vertex))
      .map(([a, b]) => [a > vertex ? a - 1 : a, b > vertex ? b - 1 : b])
  })
}
