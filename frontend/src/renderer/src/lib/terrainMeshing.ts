import type { BlockData } from '../components/BlockData'
import { blockIndex, chunkBlocks } from './blockStore.ts'
import type { BlockIndex } from './blockStore.ts'

export const TERRAIN_CHUNK_SIZE = 16
const size = TERRAIN_CHUNK_SIZE
const axes = ['x', 'y', 'z'] as const
const key = (x: number, y: number, z: number) => `${x},${y},${z}`
export interface TerrainChunk {
  key: string
  blocks: BlockData[]
  neighbors: BlockData[][]
}

const renderIndexes = new WeakMap<Map<string, TerrainChunk>, BlockIndex>()
function neighborKeys(id: string) {
  const [x, y, z] = id.split(',').map(Number)
  return [
    key(x - 1, y, z),
    key(x + 1, y, z),
    key(x, y - 1, z),
    key(x, y + 1, z),
    key(x, y, z - 1),
    key(x, y, z + 1)
  ]
}
function describeChunk(
  id: string,
  blocks: BlockData[],
  lookup: (id: string) => BlockData[] | undefined,
  old?: TerrainChunk
): TerrainChunk {
  const neighbors: BlockData[][] = []
  for (const other of neighborKeys(id)) {
    const cells = lookup(other)
    if (cells) neighbors.push(cells)
  }
  return old &&
    old.blocks === blocks &&
    old.neighbors.length === neighbors.length &&
    neighbors.every((cells, i) => cells === old.neighbors[i])
    ? old
    : { key: id, blocks, neighbors }
}

/** Live updates visit touched chunks and their neighbors, never regroup every world cell. */
export function terrainChunks(blocks: BlockData[], previous = new Map<string, TerrainChunk>()) {
  const index = blockIndex(blocks),
    oldIndex = renderIndexes.get(previous)
  if (index === oldIndex) return previous
  let result: Map<string, TerrainChunk>
  if (oldIndex && index.parentVersion === oldIndex.version) {
    result = new Map(previous)
    const affected = new Set<string>()
    for (const id of index.changed) {
      affected.add(id)
      for (const neighbor of neighborKeys(id)) affected.add(neighbor)
    }
    const lookup = (id: string) => {
      const cells = index.chunks.get(id)
      return cells ? chunkBlocks(cells) : undefined
    }
    for (const id of affected) {
      const cells = lookup(id)
      if (cells) result.set(id, describeChunk(id, cells, lookup, previous.get(id)))
      else result.delete(id)
    }
  } else {
    // Authoritative snapshots/standalone callers need one full index build.
    const groups = new Map<string, BlockData[]>()
    for (const [id, cells] of index.chunks)
      groups.set(id, chunkBlocks(cells, previous.get(id)?.blocks))
    result = new Map()
    for (const [id, cells] of groups)
      result.set(
        id,
        describeChunk(id, cells, (other) => groups.get(other), previous.get(id))
      )
  }
  renderIndexes.set(result, index)
  return result
}

/** All currently rendered block types are opaque, color-only full voxels. */
export function meshTerrain(chunk: TerrainChunk) {
  const occupied = new Set<string>()
  for (const group of [chunk.blocks, ...chunk.neighbors])
    for (const block of group) occupied.add(key(block.x, block.y, block.z))
  const origin = chunk.key.split(',').map((value) => Number(value) * size)
  const planes = new Map<
    string,
    { axis: number; sign: number; layer: number; cells: (string | undefined)[] }
  >()
  for (const block of chunk.blocks) {
    const xyz = axes.map((axis) => block[axis])
    for (let axis = 0; axis < 3; axis++)
      for (const sign of [-1, 1]) {
        const neighbor = [...xyz]
        neighbor[axis] += sign
        if (occupied.has(key(neighbor[0], neighbor[1], neighbor[2]))) continue
        const layer = xyz[axis] - origin[axis]
        const id = `${axis}:${sign}:${layer}`
        let plane = planes.get(id)
        if (!plane) {
          plane = { axis, sign, layer, cells: new Array(size * size) }
          planes.set(id, plane)
        }
        const u = (axis + 1) % 3,
          v = (axis + 2) % 3
        plane.cells[(xyz[v] - origin[v]) * size + xyz[u] - origin[u]] = block.name
      }
  }
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [],
    materials: string[] = []
  for (const { axis, sign, layer, cells } of planes.values()) {
    const u = (axis + 1) % 3,
      v = (axis + 2) % 3
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const name = cells[y * size + x]
        if (name === undefined) continue
        let width = 1,
          height = 1
        while (x + width < size && cells[y * size + x + width] === name) width++
        rows: while (y + height < size) {
          for (let dx = 0; dx < width; dx++)
            if (cells[(y + height) * size + x + dx] !== name) break rows
          height++
        }
        for (let dy = 0; dy < height; dy++)
          for (let dx = 0; dx < width; dx++) cells[(y + dy) * size + x + dx] = undefined
        const base = positions.length / 3
        const corners =
          sign === 1
            ? [
                [0, 0],
                [width, 0],
                [width, height],
                [0, height]
              ]
            : [
                [0, 0],
                [0, height],
                [width, height],
                [width, 0]
              ]
        for (const [du, dv] of corners) {
          const point = [...origin]
          point[axis] += layer + sign * 0.5
          point[u] += x + du - 0.5
          point[v] += y + dv - 0.5
          positions.push(...point)
          const normal = [0, 0, 0]
          normal[axis] = sign
          normals.push(...normal)
        }
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
        materials.push(name)
      }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    materials
  }
}
