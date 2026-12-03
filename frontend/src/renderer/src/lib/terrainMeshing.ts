import type { BlockData } from '../components/BlockData'
import { blockIndex, chunkBlocks } from './blockStore.ts'
import type { BlockIndex } from './blockStore.ts'
import { crossPlant } from './terrainPlants.ts'
import type { CrossPlant } from './terrainPlants.ts'

export const TERRAIN_CHUNK_SIZE = 16
const size = TERRAIN_CHUNK_SIZE
const axes = ['x', 'y', 'z'] as const
const key = (x: number, y: number, z: number) => `${x},${y},${z}`
const plantCorners = [
  [-1, 0],
  [1, 0],
  [1, 1],
  [-1, 1]
] as const
export interface TerrainChunk {
  key: string
  blocks: BlockData[]
  neighbors: BlockData[][]
}

export function terrainMaterialName(name: string): string {
  if (name === 'minecraft:bubble_column') return 'minecraft:water'
  return name === 'bubble_column' ? 'water' : name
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

/** Mesh terrain, merging exposed full-voxel faces that share a display material. */
export function meshTerrain(
  chunk: TerrainChunk,
  options?: {
    tileForFace: (block: BlockData, axis: number, sign: number) => number
    tileForTexture?: (name: string) => number | undefined
    transparentTiles?: ReadonlySet<number>
    blendedTiles?: ReadonlySet<number>
  }
) {
  const tileForFace = options?.tileForFace
  const tileForTexture = options?.tileForTexture
  const transparentTiles = options?.transparentTiles
  const blendedTiles = options?.blendedTiles
  const occupied = new Map<string, BlockData>()
  for (const group of [chunk.blocks, ...chunk.neighbors])
    for (const block of group) occupied.set(key(block.x, block.y, block.z), block)
  const origin = chunk.key.split(',').map((value) => Number(value) * size)
  const planes = new Map<
    string,
    {
      axis: number
      sign: number
      layer: number
      cells: (string | undefined)[]
      tiles?: Uint16Array
    }
  >()
  const plants: { block: BlockData; model: CrossPlant }[] = []
  for (const block of chunk.blocks) {
    const model = crossPlant(block.name)
    if (model) {
      plants.push({ block, model })
      continue
    }
    const xyz = axes.map((axis) => block[axis])
    const material = terrainMaterialName(block.name)
    for (let axis = 0; axis < 3; axis++)
      for (const sign of [-1, 1]) {
        const neighbor = [...xyz]
        neighbor[axis] += sign
        const adjacent = occupied.get(key(neighbor[0], neighbor[1], neighbor[2]))
        let adjacentTile: number | undefined
        if (adjacent && !crossPlant(adjacent.name)) {
          if (!transparentTiles?.size) continue
          adjacentTile = tileForFace?.(adjacent, axis, -sign) ?? 0
          if (!transparentTiles.has(adjacentTile)) continue
        }
        // Identical transparent faces share no seam.
        const tile = tileForFace?.(block, axis, sign) ?? 0
        if (tile === adjacentTile) continue
        const layer = xyz[axis] - origin[axis]
        const id = `${axis}:${sign}:${layer}`
        let plane = planes.get(id)
        if (!plane) {
          plane = {
            axis,
            sign,
            layer,
            cells: new Array(size * size),
            tiles: tileForFace && new Uint16Array(size * size)
          }
          planes.set(id, plane)
        }
        const u = (axis + 1) % 3,
          v = (axis + 2) % 3
        const index = (xyz[v] - origin[v]) * size + xyz[u] - origin[u]
        plane.cells[index] = material
        if (plane.tiles) plane.tiles[index] = tile
      }
  }
  const positions: number[] = [],
    normals: number[] = [],
    opaqueIndices: number[] = [],
    blendedIndices: number[] = [],
    materials: string[] = [],
    blockUV: number[] = [],
    blockTile: number[] = []
  for (const { axis, sign, layer, cells, tiles } of planes.values()) {
    const u = (axis + 1) % 3,
      v = (axis + 2) % 3
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const name = cells[y * size + x]
        if (name === undefined) continue
        const tile = tiles?.[y * size + x]
        const matches = (index: number): boolean => cells[index] === name && tiles?.[index] === tile
        let width = 1,
          height = 1
        while (x + width < size && matches(y * size + x + width)) width++
        rows: while (y + height < size) {
          for (let dx = 0; dx < width; dx++) if (!matches((y + height) * size + x + dx)) break rows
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
          if (tile !== undefined) {
            // Use block units so the shader repeats the texture over the merged quad.
            if (axis === 0) blockUV.push(sign > 0 ? height - dv : dv, width - du)
            else if (axis === 1) blockUV.push(dv, du)
            else blockUV.push(sign > 0 ? du : width - du, height - dv)
            blockTile.push(tile)
          }
        }
        const indices =
          tile !== undefined && blendedTiles?.has(tile) ? blendedIndices : opaqueIndices
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
        materials.push(name)
      }
  }
  for (const {
    block: { x, y, z, name },
    model
  } of plants) {
    // Older map records lack the half state. The observed lower half also
    // counts when it lives across the vertical chunk boundary.
    const below = occupied.get(key(x, y - 1, z))
    const upper =
      model.upperTexture && below && crossPlant(below.name) === model
        ? tileForTexture?.(model.upperTexture)
        : undefined
    const tile = upper ?? tileForTexture?.(model.texture) ?? 0
    const halfWidth = tile ? 0.45 : model.halfWidth
    const height = tile ? 1 : model.height
    const indices = blendedTiles?.has(tile) ? blendedIndices : opaqueIndices
    for (const diagonal of [1, -1]) {
      const base = positions.length / 3
      for (const [side, top] of plantCorners) {
        positions.push(
          x + side * halfWidth,
          y - 0.5 + top * height,
          z + side * halfWidth * diagonal
        )
        // Minecraft shades crossed plants like up-facing faces on both sides.
        normals.push(0, 1, 0)
        if (tileForFace) {
          blockUV.push((side + 1) / 2, 1 - top)
          blockTile.push(tile)
        }
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
      indices.push(base + 2, base + 1, base, base + 3, base + 2, base)
      materials.push(name)
    }
  }
  const indices = new Uint32Array(opaqueIndices.length + blendedIndices.length)
  indices.set(opaqueIndices)
  indices.set(blendedIndices, opaqueIndices.length)
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices,
    blendedIndexStart: opaqueIndices.length,
    materials,
    blockUV: new Float32Array(blockUV),
    blockTile: new Float32Array(blockTile)
  }
}
