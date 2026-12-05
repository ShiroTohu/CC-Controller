import type { BlockData } from '../components/BlockData'
import { blockIndex, chunkBlocks } from './blockStore.ts'
import type { BlockIndex } from './blockStore.ts'
import { crossPlant } from './terrainPlants.ts'
import type { CrossPlant } from './terrainPlants.ts'
import { forEachBlockShapeFace, terrainBlockBoxes } from './terrainBlockShapes.ts'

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

const isFoliage = (name: string): boolean => /(?:^|[:_])leaves$/.test(name)

// These materials are visually open even in color mode or when a pack omits
// the texture (or supplies an opaque image). Authored alpha takes precedence.
function fallbackOpacity(name: string): number {
  const id = name.slice(name.indexOf(':') + 1)
  if (id === 'water') return 0.55
  if (isFoliage(id)) return 0.65
  if (/(?:^|_)glass(?:_pane)?$/.test(id)) return 0.38
  if (['ice', 'frosted_ice', 'honey_block', 'slime_block'].includes(id)) return 0.65
  return 1
}

export function terrainCastsShadow(name: string, opacity: number): boolean {
  // Atlas cutouts are handled by the depth shader. Transparent volumes and
  // color-only foliage should not become solid blockers in the shadow map.
  return opacity === 1 && (fallbackOpacity(name) === 1 || isFoliage(name))
}

export function terrainBlocksSkylight(name: string): boolean {
  return (
    fallbackOpacity(terrainMaterialName(name)) === 1 &&
    !crossPlant(name) &&
    !/(?:^|[:_])(?:torch|lantern)$/.test(name)
  )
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
    tileForFace?: (block: BlockData, axis: number, sign: number) => number
    tileForTexture?: (name: string) => number | undefined
    transparentTiles?: ReadonlySet<number>
    blendedTiles?: ReadonlySet<number>
    skylightAt?: (x: number, y: number, z: number) => number
  }
) {
  const tileForFace = options?.tileForFace
  const tileForTexture = options?.tileForTexture
  const transparentTiles = options?.transparentTiles
  const blendedTiles = options?.blendedTiles
  const skylightAt = options?.skylightAt
  const occupied = new Map<string, BlockData>()
  const shapes = new Map<BlockData, NonNullable<ReturnType<typeof terrainBlockBoxes>>>()
  for (const group of [chunk.blocks, ...chunk.neighbors])
    for (const block of group) {
      occupied.set(key(block.x, block.y, block.z), block)
      const boxes = terrainBlockBoxes(block)
      if (boxes) shapes.set(block, boxes)
    }
  const origin = chunk.key.split(',').map((value) => Number(value) * size)
  const planes = new Map<
    string,
    {
      axis: number
      sign: number
      layer: number
      cells: (string | undefined)[]
      tiles?: Uint16Array
      skylight?: Uint8Array
    }
  >()
  const plants: { block: BlockData; model: CrossPlant }[] = []
  for (const block of chunk.blocks) {
    if (shapes.has(block)) continue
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
        const tile = tileForFace?.(block, axis, sign) ?? 0
        if (adjacent && !shapes.has(adjacent) && !crossPlant(adjacent.name)) {
          const adjacentMaterial = terrainMaterialName(adjacent.name)
          const adjacentTile = tileForFace?.(adjacent, axis, -sign) ?? 0
          const translucentVolume = fallbackOpacity(adjacentMaterial) < 1
          if (!translucentVolume && !transparentTiles?.has(adjacentTile)) continue
          // Water and glass connect with their own kind. Leaf faces remain
          // behind one another so the cutouts show the foliage inside.
          if (
            material === adjacentMaterial &&
            tile === adjacentTile &&
            !isFoliage(material) &&
            (translucentVolume || blendedTiles?.has(tile))
          )
            continue
        }
        const layer = xyz[axis] - origin[axis]
        const id = `${axis}:${sign}:${layer}`
        let plane = planes.get(id)
        if (!plane) {
          plane = {
            axis,
            sign,
            layer,
            cells: new Array(size * size),
            tiles: tileForFace && new Uint16Array(size * size),
            skylight: skylightAt && new Uint8Array(size * size)
          }
          planes.set(id, plane)
        }
        const u = (axis + 1) % 3,
          v = (axis + 2) % 3
        const index = (xyz[v] - origin[v]) * size + xyz[u] - origin[u]
        plane.cells[index] = material
        if (plane.tiles) plane.tiles[index] = tile
        if (plane.skylight && skylightAt) {
          plane.skylight[index] = skylightAt(neighbor[0], neighbor[1], neighbor[2])
        }
      }
  }
  const positions: number[] = [],
    normals: number[] = [],
    opaqueIndices: number[] = [],
    blendedIndices: number[] = [],
    materials: string[] = [],
    opacities: number[] = [],
    blockUV: number[] = [],
    blockTile: number[] = [],
    skylightLevels: number[] = []
  const quad = (
    anchor: number[],
    axis: number,
    sign: number,
    plane: number,
    [left, bottom, right, top]: [number, number, number, number],
    material: string,
    tile: number | undefined,
    light: number | undefined,
    partial = false
  ): void => {
    const u = (axis + 1) % 3
    const v = (axis + 2) % 3
    const base = positions.length / 3
    const corners =
      sign === 1
        ? [
            [left, bottom],
            [right, bottom],
            [right, top],
            [left, top]
          ]
        : [
            [left, bottom],
            [left, top],
            [right, top],
            [right, bottom]
          ]
    const normal = [0, 0, 0]
    normal[axis] = sign
    for (const [x, y] of corners) {
      const point = [...anchor]
      point[axis] += plane
      point[u] += x
      point[v] += y
      positions.push(...point)
      normals.push(...normal)
      if (tile !== undefined) {
        const du = partial ? x + 0.5 : x - left
        const dv = partial ? y + 0.5 : y - bottom
        const width = partial ? 1 : right - left
        const height = partial ? 1 : top - bottom
        if (axis === 0) blockUV.push(sign > 0 ? height - dv : dv, width - du)
        else if (axis === 1) blockUV.push(dv, du)
        else blockUV.push(sign > 0 ? du : width - du, height - dv)
        blockTile.push(tile)
      }
    }
    const opacity =
      tile !== undefined && transparentTiles?.has(tile) ? 1 : fallbackOpacity(material)
    const blended = opacity < 1 || (tile !== undefined && blendedTiles?.has(tile))
    const indices = blended ? blendedIndices : opaqueIndices
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    materials.push(material)
    opacities.push(opacity)
    if (light !== undefined) skylightLevels.push(light)
  }
  for (const { axis, sign, layer, cells, tiles, skylight } of planes.values()) {
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const name = cells[y * size + x]
        if (name === undefined) continue
        const index = y * size + x
        const tile = tiles?.[index]
        const light = skylight?.[index]
        const matches = (index: number): boolean =>
          cells[index] === name && tiles?.[index] === tile && skylight?.[index] === light
        let width = 1,
          height = 1
        while (x + width < size && matches(y * size + x + width)) width++
        rows: while (y + height < size) {
          for (let dx = 0; dx < width; dx++) if (!matches((y + height) * size + x + dx)) break rows
          height++
        }
        for (let dy = 0; dy < height; dy++)
          for (let dx = 0; dx < width; dx++) cells[(y + dy) * size + x + dx] = undefined
        // Use block units so the shader repeats the texture over the merged quad.
        quad(
          origin,
          axis,
          sign,
          layer + sign * 0.5,
          [x - 0.5, y - 0.5, x + width - 0.5, y + height - 0.5],
          name,
          tile,
          light
        )
      }
  }
  const modelPoint = (value: number) => value / 16 - 0.5
  for (const block of chunk.blocks) {
    const boxes = shapes.get(block)
    if (!boxes) continue
    const anchor = [block.x, block.y, block.z]
    const material = terrainMaterialName(block.name)
    forEachBlockShapeFace(boxes, (axis, sign, plane, left, bottom, right, top) => {
      const outside = plane === (sign > 0 ? 16 : 0)
      const lightPoint = [...anchor]
      if (outside) {
        lightPoint[axis] += sign
        const adjacent = occupied.get(key(lightPoint[0], lightPoint[1], lightPoint[2]))
        if (adjacent && !shapes.has(adjacent) && !crossPlant(adjacent.name)) {
          const adjacentTile = tileForFace?.(adjacent, axis, -sign) ?? 0
          if (
            fallbackOpacity(terrainMaterialName(adjacent.name)) === 1 &&
            !transparentTiles?.has(adjacentTile)
          )
            return
        }
      } else if (axis === 1 && sign > 0) lightPoint[1]++
      quad(
        anchor,
        axis,
        sign,
        modelPoint(plane),
        [modelPoint(left), modelPoint(bottom), modelPoint(right), modelPoint(top)],
        material,
        tileForFace?.(block, axis, sign),
        skylightAt?.(lightPoint[0], lightPoint[1], lightPoint[2]),
        true
      )
    })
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
    const light = skylightAt?.(x, y, z)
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
      opacities.push(1)
      if (light !== undefined) skylightLevels.push(light)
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
    opacities,
    skylightLevels,
    blockUV: new Float32Array(blockUV),
    blockTile: new Float32Array(blockTile)
  }
}
