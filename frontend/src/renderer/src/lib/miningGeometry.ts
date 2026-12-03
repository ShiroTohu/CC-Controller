import { MINE_AXES, MINE_BOUNDS, MINE_LIMITS, validMinePoint } from './mineSelection.ts'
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
  | { status: 'invalid' | 'incomplete'; error: string; shapeId?: string }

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

function boxError(box: MiningBox): string {
  if (
    !validMinePoint(box.lower) ||
    !validMinePoint(box.upper) ||
    MINE_AXES.some((axis) => box.lower[axis] > box.upper[axis])
  )
    return 'Enter whole block coordinates and a positive size inside the world limits.'
  if (boxVolume(box) > MINING_GEOMETRY_LIMITS.areaCells)
    return 'A box can cover at most 65,536 cells.'
  return ''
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

export function geometryBoxRuns(box: MiningBox): MiningRun[] {
  const error = boxError(box)
  if (error) throw new RangeError(error)
  const runs: MiningRun[] = []
  for (let y = box.lower.y; y <= box.upper.y; y++)
    for (let z = box.lower.z; z <= box.upper.z; z++)
      runs.push({ y, z, min_x: box.lower.x, max_x: box.upper.x })
  return runs
}

export function miningRunVolume(runs: readonly MiningRun[]): number {
  return runs.reduce((volume, run) => volume + run.max_x - run.min_x + 1, 0)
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
  let budget: number = MINING_GEOMETRY_LIMITS.draftTests
  for (const { id, geometry } of shapes) {
    if (!id || ids.has(id)) return { status: 'invalid', error: 'Mining shape IDs must be unique.' }
    ids.add(id)
    if (geometry.kind === 'box') {
      const error = boxError(geometry)
      if (error) return { status: 'invalid', shapeId: id, error }
      prepared.push({ id, box: geometry })
    } else {
      const mesh = prepareMiningMesh(geometry, budget)
      if (mesh.status === 'invalid') return { status: 'invalid', shapeId: id, error: mesh.error }
      budget -= mesh.work
      if (mesh.status === 'incomplete')
        incomplete ??= { status: 'incomplete', shapeId: id, error: mesh.error }
      else prepared.push({ id, mesh })
    }
  }
  if (incomplete) return incomplete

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
      return { status: 'invalid', error: 'Combined shapes can cover at most 65,536 cells.' }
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

export function loopCutLimit(
  geometry: MiningGeometry,
  axis: MiningAxis,
  shapeCount: number
): number {
  if (geometry.kind !== 'box' || boxError(geometry)) return 0
  return Math.max(
    0,
    Math.min(
      geometry.upper[axis] - geometry.lower[axis],
      MINING_GEOMETRY_LIMITS.shapes - shapeCount
    )
  )
}

export function loopCutBoxes(
  geometry: MiningGeometry,
  axis: MiningAxis,
  cuts: number,
  shapeCount: number
): MiningBox[] {
  if (
    geometry.kind !== 'box' ||
    !Number.isInteger(cuts) ||
    cuts < 1 ||
    cuts > loopCutLimit(geometry, axis, shapeCount)
  )
    return []
  const start = geometry.lower[axis]
  const length = geometry.upper[axis] - start + 1
  return Array.from({ length: cuts + 1 }, (_, index) => ({
    kind: 'box',
    lower: { ...geometry.lower, [axis]: start + Math.floor((index * length) / (cuts + 1)) },
    upper: {
      ...geometry.upper,
      [axis]: start + Math.floor(((index + 1) * length) / (cuts + 1)) - 1
    }
  }))
}

export function miningEdgeKey([a, b]: MiningEdge): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`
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
