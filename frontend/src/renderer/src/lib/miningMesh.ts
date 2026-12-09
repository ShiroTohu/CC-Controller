import { MINE_AXES } from './mineSelection.ts'
import type { MinePoint } from './mineSelection.ts'
import { MINING_GEOMETRY_LIMITS, miningEdgeKey, validGridVertex } from './miningGeometry.ts'
import type {
  MiningAxis,
  MiningEdge,
  MiningFace,
  MiningMesh,
  MiningRun,
  MiningTriangle
} from './miningGeometry.ts'

type Projected = [number, number]
type Points = [MinePoint, MinePoint, MinePoint]

interface SurfaceTriangle {
  ids: MiningTriangle
  points: Points
  normal: MinePoint
  axis: MiningAxis
}

interface MeshBounds {
  lower: MinePoint
  upper: MinePoint
  candidates: number
}

interface ClosedMesh {
  status: 'valid'
  bounds: MeshBounds
  surface: SurfaceTriangle[]
  faces: MiningTriangle[][]
  work: number
}

type PreparedMesh =
  | ClosedMesh
  | { status: 'incomplete'; error: string; faces: MiningTriangle[][]; work: number }
  | { status: 'invalid'; error: string }

const subtract = (a: MinePoint, b: MinePoint): MinePoint => ({
  x: a.x - b.x,
  y: a.y - b.y,
  z: a.z - b.z
})
const dot = (a: MinePoint, b: MinePoint): number => a.x * b.x + a.y * b.y + a.z * b.z
const exactDot = (a: MinePoint, b: MinePoint): bigint =>
  BigInt(a.x) * BigInt(b.x) + BigInt(a.y) * BigInt(b.y) + BigInt(a.z) * BigInt(b.z)

function coplanar(normal: MinePoint, delta: MinePoint): boolean {
  const magnitude =
    Math.abs(normal.x * delta.x) + Math.abs(normal.y * delta.y) + Math.abs(normal.z * delta.z)
  return Number.isSafeInteger(magnitude) ? dot(normal, delta) === 0 : exactDot(normal, delta) === 0n
}
const cross = (a: MinePoint, b: MinePoint): MinePoint => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x
})
const normalTo = (a: MinePoint, b: MinePoint, c: MinePoint): MinePoint =>
  cross(subtract(b, a), subtract(c, a))
const isZero = ({ x, y, z }: MinePoint): boolean => x === 0 && y === 0 && z === 0

function dominantAxis(normal: MinePoint): MiningAxis {
  return MINE_AXES.reduce((axis, next) =>
    Math.abs(normal[next]) > Math.abs(normal[axis]) ? next : axis
  )
}

function project({ x, y, z }: MinePoint, axis: MiningAxis): Projected {
  if (axis === 'x') return [y, z]
  if (axis === 'y') return [z, x]
  return [x, y]
}

function orient(a: Projected, b: Projected, p: Projected): number {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
}

function between(a: number, b: number, p: number): boolean {
  return Math.min(a, b) <= p && p <= Math.max(a, b)
}

function onSegment(a: Projected, b: Projected, p: Projected): boolean {
  return orient(a, b, p) === 0 && between(a[0], b[0], p[0]) && between(a[1], b[1], p[1])
}

function opposite(a: number, b: number): boolean {
  return (a < 0 && b > 0) || (a > 0 && b < 0)
}

function crosses(a: Projected, b: Projected, c: Projected, d: Projected): boolean {
  return opposite(orient(a, b, c), orient(a, b, d)) && opposite(orient(c, d, a), orient(c, d, b))
}

function planarTriangles(
  vertices: readonly MinePoint[],
  ids: number[]
): MiningTriangle[] | undefined {
  const origin = vertices[ids[0]]
  const normal = ids
    .slice(2)
    .map((id, index) => normalTo(origin, vertices[ids[index + 1]], vertices[id]))
    .find((value) => !isZero(value))
  if (!normal || ids.some((id) => !coplanar(normal, subtract(vertices[id], origin))))
    return undefined

  const axis = dominantAxis(normal)
  const loop = ids.map((id) => ({ id, point: project(vertices[id], axis) }))
  let area = 0
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i].point
    const b = loop[(i + 1) % loop.length].point
    const previous = loop[(i + loop.length - 1) % loop.length].point
    if (onSegment(a, b, previous) || onSegment(previous, a, b)) return undefined
    area += orient(loop[0].point, a, b)
    for (let j = i + 2; j < loop.length; j++) {
      if (i === 0 && j === loop.length - 1) continue
      const c = loop[j].point
      const d = loop[(j + 1) % loop.length].point
      if (
        crosses(a, b, c, d) ||
        onSegment(a, b, c) ||
        onSegment(a, b, d) ||
        onSegment(c, d, a) ||
        onSegment(c, d, b)
      )
        return undefined
    }
  }
  const winding = Math.sign(area)
  if (!winding) return undefined

  const triangles: MiningTriangle[] = []
  const remaining = [...loop]
  while (remaining.length > 3) {
    const ear = remaining.findIndex(({ point: b }, index) => {
      const before = (index + remaining.length - 1) % remaining.length
      const after = (index + 1) % remaining.length
      const a = remaining[before].point
      const c = remaining[after].point
      return (
        winding * orient(a, b, c) > 0 &&
        !remaining.some(
          ({ point }, j) =>
            j !== before &&
            j !== index &&
            j !== after &&
            winding * orient(a, b, point) >= 0 &&
            winding * orient(b, c, point) >= 0 &&
            winding * orient(c, a, point) >= 0
        )
      )
    })
    if (ear === -1) return undefined
    triangles.push([
      remaining[(ear + remaining.length - 1) % remaining.length].id,
      remaining[ear].id,
      remaining[(ear + 1) % remaining.length].id
    ])
    remaining.splice(ear, 1)
  }
  const [a, b, c] = remaining
  if (winding * orient(a.point, b.point, c.point) <= 0) return undefined
  triangles.push([a.id, b.id, c.id])
  return triangles
}

function directedEdges(ids: number[]): MiningEdge[] {
  return ids.map((id, index) => [id, ids[(index + 1) % ids.length]])
}

function faceTriangles(
  vertices: readonly MinePoint[],
  { vertices: ids, triangles }: MiningFace
): MiningTriangle[] | undefined {
  if (!triangles) return planarTriangles(vertices, ids)
  if (triangles.length !== ids.length - 2) return undefined
  const boundary = new Map(directedEdges(ids).map((edge) => [miningEdgeKey(edge), edge]))
  const interior = new Map<string, MiningEdge[]>()
  for (const triangle of triangles) {
    if (
      triangle.length !== 3 ||
      new Set(triangle).size !== 3 ||
      triangle.some((id) => !ids.includes(id))
    )
      return undefined
    for (const edge of directedEdges(triangle)) {
      const key = miningEdgeKey(edge)
      const side = boundary.get(key)
      if (side) {
        if (side[0] !== edge[0]) return undefined
        boundary.delete(key)
      } else {
        const matches = interior.get(key) ?? []
        matches.push(edge)
        interior.set(key, matches)
      }
    }
  }
  // A boundary edge must occur exactly once. All other edges must pair in
  // opposite directions (including edges encountered after consuming a side).
  const sides = new Set(directedEdges(ids).map(miningEdgeKey))
  if (
    boundary.size ||
    [...interior].some(
      ([key, edges]) => sides.has(key) || edges.length !== 2 || edges[0][0] === edges[1][0]
    )
  )
    return undefined
  return triangles
}

function meshBounds(vertices: readonly MinePoint[]): MeshBounds {
  const lower = { ...vertices[0] }
  const upper = { ...vertices[0] }
  for (const vertex of vertices) {
    for (const axis of MINE_AXES) {
      lower[axis] = Math.min(lower[axis], vertex[axis])
      upper[axis] = Math.max(upper[axis], vertex[axis])
    }
  }
  // Count at least one projected layer for a flat, incomplete mesh.
  const candidates = MINE_AXES.reduce(
    (total, axis) => total * Math.max(1, upper[axis] - lower[axis]),
    1
  )
  return { lower, upper, candidates }
}

export function meshFaceTriangles(mesh: MiningMesh): MiningTriangle[][] {
  if (
    !mesh.vertices.length ||
    mesh.vertices.length > MINING_GEOMETRY_LIMITS.vertices ||
    mesh.vertices.some((point) => !validGridVertex(point)) ||
    mesh.faces.length > MINING_GEOMETRY_LIMITS.triangles ||
    mesh.faces.reduce((count, face) => count + Math.max(0, face.vertices.length - 2), 0) >
      MINING_GEOMETRY_LIMITS.triangles
  )
    return []
  const vertices = mesh.vertices.map((point) => subtract(point, mesh.vertices[0]))
  return mesh.faces.map((face) => {
    if (
      face.vertices.length < 3 ||
      face.vertices.length > vertices.length ||
      face.vertices.some((index) => !vertices[index])
    )
      return []
    return faceTriangles(vertices, face) ?? []
  })
}

function insideProjected(triangle: Projected[], p: Projected): boolean {
  const [a, b, c] = triangle
  const sign = Math.sign(orient(a, b, c))
  return sign * orient(a, b, p) >= 0 && sign * orient(b, c, p) >= 0 && sign * orient(c, a, p) >= 0
}

/** Test one edge against a triangle, allowing their shared topological feature. */
function illegalContact(
  edge: MiningEdge,
  start: MinePoint,
  end: MinePoint,
  triangle: SurfaceTriangle,
  exact: boolean
): boolean {
  const origin = triangle.points[0]
  const startDelta = subtract(start, origin)
  const endDelta = subtract(end, origin)
  const exactStart = exact ? exactDot(triangle.normal, startDelta) : undefined
  const exactEnd = exact ? exactDot(triangle.normal, endDelta) : undefined
  const startPlane =
    exactStart === undefined ? dot(triangle.normal, startDelta) : Number(exactStart)
  const endPlane = exactEnd === undefined ? dot(triangle.normal, endDelta) : Number(exactEnd)
  if ((startPlane > 0 && endPlane > 0) || (startPlane < 0 && endPlane < 0)) return false

  const a = project(start, triangle.axis)
  const b = project(end, triangle.axis)
  const projected = triangle.points.map((point) => project(point, triangle.axis))
  const sharedStart = triangle.ids.includes(edge[0])
  const sharedEnd = triangle.ids.includes(edge[1])
  if (sharedStart && sharedEnd) return false
  if (startPlane === 0 && !sharedStart && insideProjected(projected, a)) return true
  if (endPlane === 0 && !sharedEnd && insideProjected(projected, b)) return true

  if (startPlane === 0 && endPlane === 0) {
    for (const [index, c] of projected.entries()) {
      const d = projected[(index + 1) % 3]
      if (crosses(a, b, c, d) || (!edge.includes(triangle.ids[index]) && onSegment(a, b, c)))
        return true
    }
  } else if (opposite(startPlane, endPlane)) {
    const sign = Math.sign(triangle.normal[triangle.axis])
    const startWeight = Math.abs(endPlane)
    const endWeight = Math.abs(startPlane)
    return projected.every((c, index) => {
      const d = projected[(index + 1) % 3]
      // Evaluate oriented area at the plane crossing without rounding a
      // fractional coordinate. The denominator would be strictly positive.
      const aArea = orient(c, d, a)
      const bArea = orient(c, d, b)
      if (exactStart !== undefined && exactEnd !== undefined) {
        const area = exactEnd * BigInt(aArea) - exactStart * BigInt(bArea)
        return BigInt(sign * Math.sign(endPlane)) * area >= 0n
      }
      return sign * (startWeight * aArea + endWeight * bArea) >= 0
    })
  }
  return false
}

function trianglesIntersect(a: SurfaceTriangle, b: SurfaceTriangle, exact: boolean): boolean {
  if (a.ids.every((id) => b.ids.includes(id))) return true
  return [a, b].some((source) => {
    const target = source === a ? b : a
    return directedEdges(source.ids).some((edge, index) =>
      illegalContact(edge, source.points[index], source.points[(index + 1) % 3], target, exact)
    )
  })
}

interface EdgeUse {
  edge: MiningEdge
  index: number
}

function reachable(start: number, neighbors: ReadonlySet<number>[]): number {
  const visited = new Set([start])
  const pending = [start]
  while (pending.length) {
    const last = pending.pop()!
    for (const next of neighbors[last]) {
      if (!visited.has(next)) {
        visited.add(next)
        pending.push(next)
      }
    }
  }
  return visited.size
}

function topologyError(
  surface: SurfaceTriangle[],
  vertices: MinePoint[]
): { error: string; open: boolean } {
  const edges = new Map<string, EdgeUse[]>()
  const incidence = vertices.map(() => new Set<number>())
  const neighbors = surface.map(() => new Set<number>())
  const fanNeighbors = vertices.map(() => new Map<number, Set<number>>())
  for (const [index, { ids }] of surface.entries()) {
    for (const id of ids) {
      incidence[id].add(index)
      fanNeighbors[id].set(index, new Set())
    }
    for (const edge of directedEdges(ids)) {
      const key = miningEdgeKey(edge)
      const uses = edges.get(key) ?? []
      uses.push({ edge, index })
      edges.set(key, uses)
    }
  }
  let open = false
  for (const uses of edges.values()) {
    if (uses.length === 1) {
      open = true
      continue
    }
    const [first, second] = uses
    if (uses.length !== 2 || first.edge[0] === second.edge[0])
      return { error: 'Faces must join at manifold edges with consistent orientation.', open }
    neighbors[first.index].add(second.index)
    neighbors[second.index].add(first.index)
    for (const vertex of first.edge) {
      fanNeighbors[vertex].get(first.index)!.add(second.index)
      fanNeighbors[vertex].get(second.index)!.add(first.index)
    }
  }

  for (const [vertex, faces] of incidence.entries()) {
    if (!faces.size) continue
    const first = faces.values().next().value!
    const visited = new Set([first])
    const pending = [first]
    const fan = fanNeighbors[vertex]
    while (pending.length) {
      for (const next of fan.get(pending.pop()!)!) {
        if (!visited.has(next)) {
          visited.add(next)
          pending.push(next)
        }
      }
    }
    if (visited.size !== faces.size)
      return { error: 'Each vertex must have a single connected fan of faces.', open }
  }
  if (!open && surface.length && reachable(0, neighbors) !== surface.length)
    return { error: 'A mining shape must be one connected shell.', open }
  return { error: '', open }
}

export function prepareMiningMesh(mesh: MiningMesh): PreparedMesh {
  const invalid = (error: string): PreparedMesh => ({ status: 'invalid', error })
  if (!mesh.vertices.length || mesh.vertices.length > MINING_GEOMETRY_LIMITS.vertices)
    return invalid('Custom shapes must have between 1 and 128 vertices.')
  if (mesh.vertices.some((point) => !validGridVertex(point)))
    return invalid('Use whole grid vertices inside the world limits.')
  const coordinates = new Set(mesh.vertices.map(({ x, y, z }) => `${x},${y},${z}`))
  if (coordinates.size !== mesh.vertices.length)
    return invalid('A mesh cannot have repeat vertices.')
  if (mesh.faces.length > MINING_GEOMETRY_LIMITS.triangles)
    return invalid('Custom shapes can have at most 256 triangles.')
  const bounds = meshBounds(mesh.vertices)
  const exact = bounds.candidates > MINING_GEOMETRY_LIMITS.candidateCells

  let triangleCount = 0
  const used = new Set<number>()
  for (const face of mesh.faces) {
    if (
      face.vertices.length < 3 ||
      face.vertices.length > mesh.vertices.length ||
      new Set(face.vertices).size !== face.vertices.length ||
      face.vertices.some((id) => !Number.isInteger(id) || !mesh.vertices[id])
    )
      return invalid('Faces must use at least three distinct, existing vertices.')
    triangleCount += face.vertices.length - 2
    if (triangleCount > MINING_GEOMETRY_LIMITS.triangles)
      return invalid('Custom shapes can have at most 256 triangles.')
    for (const id of face.vertices) used.add(id)
  }
  const wires = mesh.wires ?? []
  // Single-vertex extrusions produce a forest. A wire cannot use more edges
  // than there are vertices, even after some segments are consumed by fills.
  if (wires.length >= mesh.vertices.length) return invalid('Too many wire segments for this shape.')
  const wireKeys = new Set<string>()
  for (const edge of wires) {
    if (
      edge.length !== 2 ||
      edge[0] === edge[1] ||
      edge.some((id) => !Number.isInteger(id) || !mesh.vertices[id]) ||
      wireKeys.has(miningEdgeKey(edge))
    )
      return invalid('Wire segments must be unique and join two existing vertices.')
    wireKeys.add(miningEdgeKey(edge))
    for (const id of edge) used.add(id)
  }
  if (used.size !== mesh.vertices.length)
    return invalid('Remove vertices unused by any face or wire.')

  const work = bounds.candidates * triangleCount

  // Large drafts use exact plane and intersection products even when they
  // exceed the size we can voxelize for review.
  const vertices = mesh.vertices.map((point) => subtract(point, bounds.lower))
  const faces: MiningTriangle[][] = []
  const surface: SurfaceTriangle[] = []
  for (const face of mesh.faces) {
    const triangles = faceTriangles(vertices, face)
    if (!triangles)
      return invalid('Use a simple planar face boundary or a valid explicit triangulation.')
    faces.push(triangles)
    for (const ids of triangles) {
      const [a, b, c] = ids
      const points: Points = [vertices[a], vertices[b], vertices[c]]
      const normal = normalTo(...points)
      if (isZero(normal)) return invalid('A face contains a degenerate triangle.')
      surface.push({ ids, points, normal, axis: dominantAxis(normal) })
    }
  }

  const topology = topologyError(surface, vertices)
  if (topology.error) return invalid(topology.error)
  for (const [index, triangle] of surface.entries()) {
    for (let next = index + 1; next < surface.length; next++) {
      if (trianglesIntersect(triangle, surface[next], exact))
        return invalid('Mesh faces overlap or intersect outside their shared edges and vertices.')
    }
  }
  if (wires.length || topology.open || !surface.length)
    return {
      status: 'incomplete',
      error: 'Close the mesh and remove all loose wires before review.',
      faces,
      work
    }
  if (
    surface.reduce((volume, { normal, points }) => volume + exactDot(normal, points[0]), 0n) === 0n
  )
    return invalid('A closed mesh needs nonzero volume.')
  return { status: 'valid', bounds, surface, faces, work }
}

interface CenterTriangle {
  normal: MinePoint
  point: MinePoint
  boundary: Projected[]
  ray?: Projected[]
  axis: MiningAxis
}

function double(point: MinePoint): MinePoint {
  return { x: 2 * point.x, y: 2 * point.y, z: 2 * point.z }
}

// Half-open rasterization in YZ corresponds to evaluating an infinitesimally
// shifted ray (+Y first, then +Z). It counts a shared diagonal once and a
// tangent silhouette zero or twice, including when the ray hits a vertex.
function hitsProjectedRay(ray: Projected[], point: Projected): boolean {
  const [a, b, c] = ray
  return [
    [a, b],
    [b, c],
    [c, a]
  ].every(([start, end]) => {
    const side = orient(start, end, point)
    return (
      side > 0 || (side === 0 && (end[1] < start[1] || (end[1] === start[1] && end[0] > start[0])))
    )
  })
}

function containsCenter(triangles: CenterTriangle[], center: MinePoint): boolean {
  let inside = false
  const rayPoint = project(center, 'x')
  for (const { normal, point, boundary, ray, axis } of triangles) {
    const plane = dot(normal, subtract(center, point))
    if (plane === 0 && insideProjected(boundary, project(center, axis))) return true
    if (ray && opposite(plane, normal.x) && hitsProjectedRay(ray, rayPoint)) inside = !inside
  }
  return inside
}

export function meshRuns({ bounds: { lower, upper }, surface }: ClosedMesh): MiningRun[] {
  const triangles = surface.map(({ normal, points, axis }): CenterTriangle => {
    const doubled = points.map(double)
    return {
      normal,
      point: doubled[0],
      axis,
      boundary: doubled.map((point) => project(point, axis)),
      ray: normal.x
        ? (normal.x > 0 ? doubled : [...doubled].reverse()).map((point) => project(point, 'x'))
        : undefined
    }
  })
  const runs: MiningRun[] = []
  for (let y = lower.y; y < upper.y; y++) {
    for (let z = lower.z; z < upper.z; z++) {
      let start: number | undefined
      for (let x = lower.x; x < upper.x; x++) {
        if (
          containsCenter(triangles, {
            x: 2 * (x - lower.x) + 1,
            y: 2 * (y - lower.y) + 1,
            z: 2 * (z - lower.z) + 1
          })
        ) {
          start ??= x
        } else if (start !== undefined) {
          runs.push({ y, z, min_x: start, max_x: x - 1 })
          start = undefined
        }
      }
      if (start !== undefined) runs.push({ y, z, min_x: start, max_x: upper.x - 1 })
    }
  }
  return runs
}

type Span = [min: number, max: number]

/** Round a doubled grid coordinate to the block centers on either side. */
function centerBounds(numerator: bigint, denominator: bigint): [ceil: number, floor: number] {
  if (denominator < 0n) {
    numerator = -numerator
    denominator = -denominator
  }
  const offset = numerator - denominator
  const stride = 2n * denominator
  const truncated = Number(offset / stride)
  const remainder = offset % stride
  return [truncated + Number(remainder > 0n), truncated - Number(remainder < 0n)]
}

/** Slice a projected triangle at an odd (block center) ordinate. */
function sectionCells(points: Projected[], ordinate: number): Span | undefined {
  let min = Infinity
  let max = -Infinity
  for (const [index, a] of points.entries()) {
    const b = points[(index + 1) % 3]
    if ((a[1] < ordinate) === (b[1] < ordinate)) continue
    const denominator = BigInt(b[1] - a[1])
    const numerator = BigInt(a[0]) * denominator + BigInt(b[0] - a[0]) * BigInt(ordinate - a[1])
    const [ceil, floor] = centerBounds(numerator, denominator)
    min = Math.min(min, ceil)
    max = Math.max(max, floor)
  }
  return min <= max ? [min, max] : undefined
}

function mergeSpans(spans: Span[]): Span[] {
  const merged: Span[] = []
  for (const span of spans.sort((a, b) => a[0] - b[0])) {
    const previous = merged.at(-1)
    if (previous && span[0] <= previous[1] + 1) previous[1] = Math.max(previous[1], span[1])
    else merged.push(span)
  }
  return merged
}

type ScanlineTriangle = {
  normal: MinePoint
  point: MinePoint
  footprint: Projected[]
  ray?: Projected[]
  parallel?: { points: Projected[]; ordinate: 'y' | 'z' }
}

function scanlineSpans(triangles: ScanlineTriangle[], y: number, z: number): Span[] {
  const spans: Span[] = []
  const transitions: number[] = []
  const rayPoint: Projected = [y, z]
  for (const { normal, point, ray, parallel } of triangles) {
    const delta = { x: point.x, y: point.y - y, z: point.z - z }
    if (ray && insideProjected(ray, rayPoint)) {
      const [ceil, floor] = centerBounds(exactDot(normal, delta), BigInt(normal.x))
      if (hitsProjectedRay(ray, rayPoint)) transitions.push(ceil)
      // Centers on the surface belong to the region, even at a tangent.
      if (ceil === floor) spans.push([ceil, ceil])
    } else if (parallel && coplanar(normal, delta)) {
      const span = sectionCells(parallel.points, parallel.ordinate === 'y' ? y : z)
      if (span) spans.push(span)
    }
  }
  transitions.sort((a, b) => a - b)
  for (let index = 1; index < transitions.length; index += 2) {
    const start = transitions[index - 1]
    const end = transitions[index] - 1
    if (start <= end) spans.push([start, end])
  }
  return mergeSpans(spans)
}

/** Rasterize exact X intervals without testing each block along the row. */
export function wideMeshRuns(
  { bounds: { lower, upper }, surface }: ClosedMesh,
  maxWork: number
): { runs: MiningRun[]; work: number } | null {
  const triangles = surface.map(({ normal, points, axis }): ScanlineTriangle => {
    const doubled = points.map(double)
    const footprint = doubled.map(({ y, z }): Projected => [z, y])
    const base = { normal, point: doubled[0], footprint }
    if (normal.x) {
      const facing = normal.x > 0 ? doubled : [...doubled].reverse()
      return { ...base, ray: facing.map((point) => project(point, 'x')) }
    }
    const ordinate = axis === 'y' ? 'z' : 'y'
    return { ...base, parallel: { ordinate, points: doubled.map((point) => [point.x, point[ordinate]]) } }
  })
  const runs: MiningRun[] = []
  let work = 0
  for (let y = lower.y; y < upper.y; y++) {
    const row = 2 * (y - lower.y) + 1
    const footprint = mergeSpans(triangles.flatMap(({ footprint }) => {
      const span = sectionCells(footprint, row)
      return span ? [span] : []
    }))
    for (const [first, last] of footprint) {
      for (let z = first; z <= last; z++) {
        work += triangles.length
        if (work > maxWork) return null
        for (const [min, max] of scanlineSpans(triangles, row, 2 * z + 1))
          runs.push({ y, z: lower.z + z, min_x: lower.x + min, max_x: lower.x + max })
        if (runs.length > MINING_GEOMETRY_LIMITS.runs) return null
      }
    }
  }
  return { runs, work }
}
