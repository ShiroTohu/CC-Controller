import type { BlockData } from '../components/BlockData'

export const TERRAIN_CHUNK_SIZE = 16
const size = TERRAIN_CHUNK_SIZE
const axes = ['x', 'y', 'z'] as const
const key = (x: number, y: number, z: number) => `${x},${y},${z}`
export interface TerrainChunk {
  key: string
  blocks: BlockData[]
  neighbors: BlockData[][]
}

/** Reuse chunks until their cells or an immediate neighbor chunk changes. */
export function terrainChunks(blocks: BlockData[], previous = new Map<string, TerrainChunk>()) {
  const groups = new Map<string, BlockData[]>()
  for (const block of blocks) {
    const id = key(
      Math.floor(block.x / size),
      Math.floor(block.y / size),
      Math.floor(block.z / size)
    )
    let group = groups.get(id)
    if (!group) {
      group = []
      groups.set(id, group)
    }
    group.push(block)
  }
  for (const [id, group] of groups) {
    const old = previous.get(id)?.blocks
    if (old?.length === group.length && group.every((block, i) => block === old[i]))
      groups.set(id, old)
  }
  const result = new Map<string, TerrainChunk>()
  for (const [id, group] of groups) {
    const xyz = id.split(',').map(Number)
    const neighbors: BlockData[][] = []
    for (let axis = 0; axis < 3; axis++)
      for (const sign of [-1, 1]) {
        const other = [...xyz]
        other[axis] += sign
        const neighbor = groups.get(key(other[0], other[1], other[2]))
        if (neighbor) neighbors.push(neighbor)
      }
    const old = previous.get(id)
    result.set(
      id,
      old &&
        old.blocks === group &&
        old.neighbors.length === neighbors.length &&
        neighbors.every((value, i) => value === old.neighbors[i])
        ? old
        : { key: id, blocks: group, neighbors }
    )
  }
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
