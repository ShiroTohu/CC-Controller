import { ShapeUtils, Vector2 } from 'three'
import { chunkKey, MAX_SELECTED_CHUNKS } from './chunkSelection.ts'
import type { ChunkCoordinate } from './chunkSelection'
import { draftCubeBoundsError, MINE_BOUNDS, MINE_LIMITS } from './mineSelection.ts'
import { MINING_GEOMETRY_LIMITS, miningOpenEdges } from './miningGeometry.ts'
import type {
  MiningBox,
  MiningFace,
  MiningGeometry,
  MiningMesh,
  MiningTriangle
} from './miningGeometry'
import { TERRAIN_CHUNK_SIZE as size } from './terrainMeshing.ts'

const neighbors = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0]
]
const corners = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1]
]

export function chunkMiningY(dimension: string): { min: number; max: number } {
  return {
    min: MINE_BOUNDS.y.min,
    max:
      dimension === 'minecraft:the_nether' || dimension === 'minecraft:the_end'
        ? 255
        : MINE_BOUNDS.y.max
  }
}

function connectedChunks(
  remaining: Map<string, ChunkCoordinate>,
  first: ChunkCoordinate
): ChunkCoordinate[] {
  const group = [first]
  remaining.delete(chunkKey(first))
  for (const { x, z } of group) {
    for (const [dx, dz] of neighbors) {
      const key = chunkKey({ x: x + dx, z: z + dz })
      const neighbor = remaining.get(key)
      if (!neighbor) continue
      remaining.delete(key)
      group.push(neighbor)
    }
  }
  return group
}

/** Trace each exposed edge once; a corner touch within one component is non-manifold. */
function chunkRings(chunks: ChunkCoordinate[]): ChunkCoordinate[][] | undefined {
  const occupied = new Set(chunks.map(chunkKey))
  const outgoing = new Map<string, { from: ChunkCoordinate; to: ChunkCoordinate }>()
  for (const { x, z } of chunks) {
    for (const [i, [dx, dz]] of neighbors.entries()) {
      if (occupied.has(chunkKey({ x: x + dx, z: z + dz }))) continue
      const [ax, az] = corners[i]
      const [bx, bz] = corners[(i + 1) % corners.length]
      const from = { x: x + ax, z: z + az }
      const key = chunkKey(from)
      if (outgoing.has(key)) return undefined
      outgoing.set(key, { from, to: { x: x + bx, z: z + bz } })
    }
  }

  const rings: ChunkCoordinate[][] = []
  while (outgoing.size) {
    const start = outgoing.keys().next().value!
    const points: ChunkCoordinate[] = []
    let key = start
    do {
      const edge = outgoing.get(key)
      if (!edge) return undefined
      outgoing.delete(key)
      points.push(edge.from)
      key = chunkKey(edge.to)
    } while (key !== start)
    rings.push(
      points.filter(({ x, z }, i) => {
        const before = points[(i + points.length - 1) % points.length]
        const after = points[(i + 1) % points.length]
        return (before.x !== x || after.x !== x) && (before.z !== z || after.z !== z)
      })
    )
  }
  return rings
}

function splitCapTriangle(
  points: Vector2[],
  triangle: MiningTriangle,
  triangles: MiningTriangle[]
): void {
  // Earcut can skip aligned corners while bridging holes. Split those edges
  // at the original corners so the caps and walls use the same segments.
  for (const [i, a] of triangle.entries()) {
    const b = triangle[(i + 1) % 3]
    const c = triangle[(i + 2) % 3]
    const start = points[a]
    const dx = points[b].x - start.x
    const dz = points[b].y - start.y
    const lengthSquared = dx * dx + dz * dz
    const split = points.findIndex(({ x, y }) => {
      const along = (x - start.x) * dx + (y - start.y) * dz
      return along > 0 && along < lengthSquared && (x - start.x) * dz === (y - start.y) * dx
    })
    if (split === -1) continue
    splitCapTriangle(points, [a, split, c], triangles)
    splitCapTriangle(points, [split, b, c], triangles)
    return
  }
  triangles.push(triangle)
}

function shellFromRings(
  rings: ChunkCoordinate[][],
  min: number,
  max: number
): MiningMesh | undefined {
  const outlines = rings.map((ring) => ring.map(({ x, z }) => new Vector2(x, z)))
  const exterior = outlines.findIndex((ring) => ShapeUtils.area(ring) > 0)
  if (exterior === -1) return undefined
  const [outer] = outlines.splice(exterior, 1)
  const ordered = [outer, ...outlines]
  const points = ordered.flat()
  if (points.length * 2 > MINING_GEOMETRY_LIMITS.vertices) return undefined

  const count = points.length
  const vertices = [min, max + 1].flatMap((y) =>
    points.map(({ x, y: z }) => ({ x: x * size, y, z: z * size }))
  )
  let caps: number[][] = [points.map((_, index) => index)]
  if (outlines.length) {
    const triangles: MiningTriangle[] = []
    for (const [a, b, c] of ShapeUtils.triangulateShape(outer, outlines)) {
      const area = ShapeUtils.area([points[a], points[b], points[c]])
      if (area) splitCapTriangle(points, area > 0 ? [a, b, c] : [c, b, a], triangles)
    }
    if (!triangles.length) return undefined
    caps = triangles
  }
  const faces: MiningFace[] = caps.flatMap((bottom) => [
    { vertices: bottom },
    { vertices: bottom.map((id) => id + count).reverse() }
  ])
  let offset = 0
  for (const ring of ordered) {
    for (let i = 0; i < ring.length; i++) {
      const a = offset + i
      const b = offset + ((i + 1) % ring.length)
      faces.push({ vertices: [a, a + count, b + count, b] })
    }
    offset += ring.length
  }
  if (
    faces.reduce((count, face) => count + face.vertices.length - 2, 0) >
    MINING_GEOMETRY_LIMITS.triangles
  )
    return undefined
  const mesh: MiningMesh = { kind: 'mesh', vertices, faces }
  return miningOpenEdges(mesh).length ? undefined : mesh
}

export function geometryFromChunks(
  chunks: readonly ChunkCoordinate[],
  dimension: string,
  maxShapes = MINE_LIMITS.cubes
): { ok: true; geometries: MiningGeometry[] } | { ok: false; error: string } {
  if (
    !chunks.length ||
    chunks.length > MAX_SELECTED_CHUNKS ||
    chunks.some(({ x, z }) => !Number.isSafeInteger(x) || !Number.isSafeInteger(z))
  )
    return { ok: false, error: 'Select chunks on the world grid first.' }

  const remaining = new Map(chunks.map((chunk) => [chunkKey(chunk), chunk]))
  const { min, max } = chunkMiningY(dimension)
  const geometries: MiningGeometry[] = []
  while (remaining.size) {
    if (geometries.length >= maxShapes)
      return { ok: false, error: 'The selection exceeds the draft’s available shape slots.' }
    const component = connectedChunks(remaining, remaining.values().next().value!)
    const xs = component.map(({ x }) => x)
    const zs = component.map(({ z }) => z)
    const box: MiningBox = {
      kind: 'box',
      lower: { x: Math.min(...xs) * size, y: min, z: Math.min(...zs) * size },
      upper: { x: (Math.max(...xs) + 1) * size - 1, y: max, z: (Math.max(...zs) + 1) * size - 1 }
    }
    if (draftCubeBoundsError(box))
      return { ok: false, error: 'The selected chunks must fit within the world bounds.' }
    if (
      (box.upper.x - box.lower.x + 1) * (box.upper.z - box.lower.z + 1) ===
      component.length * size ** 2
    ) {
      geometries.push(box)
      continue
    }
    const rings = chunkRings(component)
    if (!rings)
      return {
        ok: false,
        error: 'Fill or separate corner contacts in the connected selection first.'
      }
    const shell = shellFromRings(rings, min, max)
    if (!shell)
      return {
        ok: false,
        error: 'This chunk outline is too complex. Add smaller selections as separate shapes.'
      }
    geometries.push(shell)
  }
  return { ok: true, geometries }
}
