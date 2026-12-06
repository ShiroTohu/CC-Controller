import type { BlockData } from '../components/BlockData'
import { blockChunkKey, blockIndex, chunkBlocks } from './blockStore.ts'
import type { BlockGroup, BlockIndex, BlockSource } from './blockStore.ts'
import { localCell, PackedSection } from './packedTerrain.ts'
import {
  crossPlant,
  cropAge,
  flowerPotPlant,
  isCobweb,
  isFlowerPot,
  plantTextureNames
} from './terrainPlants.ts'
import type { CrossPlant } from './terrainPlants.ts'
import {
  forEachBlockShapeFace,
  isDecoratedPot,
  isDirtPath,
  isIronBars,
  isTerrainLantern,
  isTerrainTorch,
  terrainBlockBoxes,
  terrainSignAngle
} from './terrainBlockShapes.ts'
import { attachmentDisplayBlock, isOrientationAttachment } from './terrainAttachments.ts'
import { blockForRendering, blockStateFlag } from './blockState.ts'
import { bedTextureUV, isTerrainBed, terrainBed } from './terrainBeds.ts'
import { isTerrainRail, terrainRail } from './terrainRails.ts'
import {
  chestFaceRegion,
  chestFaceTileName,
  chestTextureUV,
  isTerrainChest,
  terrainChest
} from './terrainChests.ts'

export const TERRAIN_CHUNK_SIZE = 16
const size = TERRAIN_CHUNK_SIZE
const axes = ['x', 'y', 'z'] as const
const key = (x: number, y: number, z: number): string => `${x},${y},${z}`
const plantCorners = [
  [-1, 0],
  [1, 0],
  [1, 1],
  [-1, 1]
] as const
const webStrands = (() => {
  const segment = ([x, y]: number[], [u, v]: number[]): [number, number][] => {
    const length = Math.hypot((u - x) / 2, v - y)
    const dx = ((v - y) / length) * 0.025
    const dy = ((x - u) / length) * 0.00625
    return [[x - dx, y - dy], [u - dx, v - dy], [u + dx, v + dy], [x + dx, y + dy]]
  }
  const edge = (i: number, radius: number): number[] => [
    Math.sin(i * Math.PI / 4) * radius,
    0.5 + (Math.cos(i * Math.PI / 4) * radius) / 2
  ]
  return Array.from({ length: 8 }, (_, i) => [
    segment([0, 0.5], edge(i, 0.91)),
    segment(edge(i, 0.4), edge(i + 1, 0.4)),
    segment(edge(i, 0.73), edge(i + 1, 0.73))
  ]).flat()
})()
export interface TerrainChunk {
  key: string
  blocks: BlockGroup
  neighbors: BlockGroup[]
  /** Observed air, including neighboring chunks; absent keys are unknown. */
  air?: ReadonlySet<string>
}

export function terrainMaterialName(name: string): string {
  if (name === 'minecraft:bubble_column') return 'minecraft:water'
  return name === 'bubble_column' ? 'water' : name
}

export const isFoliage = (name: string): boolean => /(?:^|[:_])leaves$/.test(name)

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
  return !isCobweb(name) && !isTerrainRail(name) &&
    opacity === 1 && (fallbackOpacity(name) === 1 || isFoliage(name))
}

export function terrainBlocksSkylight(block: BlockData): boolean {
  const { name } = block
  return (
    fallbackOpacity(terrainMaterialName(name)) === 1 &&
    !crossPlant(name) &&
    !isTerrainBed(name) &&
    !isTerrainRail(name) &&
    !isTerrainChest(name) &&
    !terrainBlockBoxes(blockForRendering(block))
  )
}

const renderIndexes = new WeakMap<Map<string, TerrainChunk>, BlockIndex>()
const neighborOffsets = [
  [-1, 0, 0],
  [1, 0, 0],
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1]
]
const railOffsets = [-1, 1].flatMap((y) => [
  [-1, y, 0], [1, y, 0], [0, y, -1], [0, y, 1]
])
const railPresence = new WeakMap<BlockGroup, boolean>()
function neighborKeys(id: string, offsets = neighborOffsets): string[] {
  const [x, y, z] = id.split(',').map(Number)
  return offsets.map(([dx, dy, dz]) => key(x + dx, y + dy, z + dz))
}
function hasRails(blocks?: BlockGroup): boolean {
  if (!blocks) return false
  const cached = railPresence.get(blocks)
  if (cached !== undefined) return cached
  const styles = blocks instanceof PackedSection ? blocks.palette : blocks
  const rails = styles.some(({ name }) => isTerrainRail(name))
  railPresence.set(blocks, rails)
  return rails
}
function describeChunk(
  id: string,
  blocks: BlockGroup,
  lookup: (id: string) => BlockGroup | undefined,
  index: BlockIndex,
  old?: TerrainChunk
): TerrainChunk {
  const neighbors: BlockGroup[] = []
  const connected = neighborKeys(id)
  if (hasRails(blocks)) connected.push(...neighborKeys(id, railOffsets))
  for (const other of connected) {
    const cells = lookup(other)
    if (cells) neighbors.push(cells)
  }
  // Mesh jobs only need observed air next to potential attachments, not the
  // full air data for every section in the request.
  let air: Set<string> | undefined
  if (index.air.size) {
    const attachments = Array.isArray(blocks)
      ? blocks.filter(({ name }) => isOrientationAttachment(name))
      : blocks.positions(isOrientationAttachment)
    for (const block of attachments) {
      for (const [dx, dy, dz] of neighborOffsets) {
        const point = { x: block.x + dx, y: block.y + dy, z: block.z + dz }
        if (index.air.get(blockChunkKey(point))?.has(localCell(point))) {
          air ??= new Set()
          air.add(key(point.x, point.y, point.z))
        }
      }
    }
  }
  return old &&
    old.blocks === blocks &&
    old.neighbors.length === neighbors.length &&
    neighbors.every((cells, i) => cells === old.neighbors[i]) &&
    (old.air?.size ?? 0) === (air?.size ?? 0) &&
    (!air || [...air].every((cell) => old.air?.has(cell)))
    ? old
    : { key: id, blocks, neighbors, air }
}

/** Live updates visit touched chunks and their neighbors, never regroup every world cell. */
export function terrainChunks(
  blocks: BlockSource,
  previous = new Map<string, TerrainChunk>()
): Map<string, TerrainChunk> {
  const index = blockIndex(blocks),
    oldIndex = renderIndexes.get(previous)
  if (index === oldIndex) return previous
  let result: Map<string, TerrainChunk>
  if (oldIndex && index.parentVersion === oldIndex.version) {
    result = new Map(previous)
    const affected = new Set<string>()
    const lookup = (id: string): BlockGroup | undefined => {
      const cells = index.chunks.get(id)
      return cells ? chunkBlocks(cells) : undefined
    }
    for (const id of index.changed) {
      affected.add(id)
      for (const neighbor of neighborKeys(id)) affected.add(neighbor)
      for (const neighbor of neighborKeys(id, railOffsets))
        if (hasRails(lookup(neighbor))) affected.add(neighbor)
    }
    for (const id of affected) {
      const cells = lookup(id)
      if (cells) result.set(id, describeChunk(id, cells, lookup, index, previous.get(id)))
      else result.delete(id)
    }
  } else {
    // Authoritative snapshots/standalone callers need one full index build.
    const groups = new Map<string, BlockGroup>()
    for (const [id, cells] of index.chunks)
      groups.set(id, chunkBlocks(cells, previous.get(id)?.blocks))
    result = new Map()
    for (const [id, cells] of groups)
      result.set(
        id,
        describeChunk(id, cells, (other) => groups.get(other), index, previous.get(id))
      )
  }
  renderIndexes.set(result, index)
  return result
}

export interface TerrainGeometry {
  positions: Float32Array
  normals: Float32Array
  indices: Uint16Array | Uint32Array
  blendedIndexStart: number
  materials: string[]
  opacities: number[]
  skylightLevels: number[]
  blockLightLevels: number[]
  blockUV: Float32Array
  blockTile: Float32Array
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
    blockLightAt?: (x: number, y: number, z: number) => number
  }
): TerrainGeometry {
  const tileForFace = options?.tileForFace
  const tileForTexture = options?.tileForTexture
  const textured = !!(tileForFace || tileForTexture)
  const transparentTiles = options?.transparentTiles
  const blendedTiles = options?.blendedTiles
  const skylightAt = options?.skylightAt
  const blockLightAt = options?.blockLightAt
  const faceBlockLight = (block: BlockData, [x, y, z]: number[]): number | undefined =>
    blockLightAt && Math.max(blockLightAt(block.x, block.y, block.z), blockLightAt(x, y, z))
  const cells = Array.isArray(chunk.blocks) ? chunk.blocks : Array.from(chunk.blocks)
  const occupied = new Map<string, BlockData>()
  const shapes = new Map<BlockData, NonNullable<ReturnType<typeof terrainBlockBoxes>>>()
  const chests = new Map<BlockData, NonNullable<ReturnType<typeof terrainChest>>>()
  const beds = new Map<BlockData, NonNullable<ReturnType<typeof terrainBed>>>()
  const displayBlocks = new Map<BlockData, BlockData>()
  for (const group of [cells, ...chunk.neighbors])
    for (const block of group) occupied.set(key(block.x, block.y, block.z), block)
  const neighborAt = (x: number, y: number, z: number): BlockData | null | undefined => {
    const cell = key(x, y, z)
    return occupied.get(cell) ?? (chunk.air?.has(cell) ? null : undefined)
  }
  for (const block of occupied.values()) {
    const chest = terrainChest(block)
    if (chest) {
      chests.set(block, chest)
      continue
    }
    const bed = terrainBed(block, neighborAt)
    if (bed) {
      beds.set(block, bed)
      continue
    }
    const display = attachmentDisplayBlock(block, neighborAt)
    if (display !== block) displayBlocks.set(block, display)
    const boxes = terrainBlockBoxes(display)
    if (boxes) shapes.set(block, boxes)
  }
  const partial = (block: BlockData): boolean =>
    shapes.has(block) || chests.has(block) || beds.has(block) || isTerrainRail(block.name) || !!crossPlant(block.name)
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
      blockLight?: Uint8Array
    }
  >()
  const plants: { block: BlockData; model: CrossPlant; potted?: string }[] = []
  for (const block of cells) {
    const potted = flowerPotPlant(block.name)
    if (potted && potted !== 'cactus' && potted !== 'bamboo') {
      const model = crossPlant(potted) ?? {
        texture: `minecraft:${potted}`,
        halfWidth: 0.28,
        height: 0.65
      }
      plants.push({ block, model, potted })
    }
    if (shapes.has(block) || chests.has(block) || beds.has(block) || isTerrainRail(block.name)) continue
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
        if (adjacent && !partial(adjacent)) {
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
            tiles: textured ? new Uint16Array(size * size) : undefined,
            skylight: skylightAt && new Uint8Array(size * size),
            blockLight: blockLightAt && new Uint8Array(size * size)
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
        if (plane.blockLight) plane.blockLight[index] = faceBlockLight(block, neighbor) ?? 0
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
    skylightLevels: number[] = [],
    blockLightLevels: number[] = []
  const quad = (
    anchor: number[],
    axis: number,
    sign: number,
    plane: number,
    [left, bottom, right, top]: [number, number, number, number],
    material: string,
    tile: number | undefined,
    light: number | undefined,
    partial = false,
    emission?: number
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
    if (emission !== undefined) blockLightLevels.push(emission)
  }
  for (const { axis, sign, layer, cells, tiles, skylight, blockLight } of planes.values()) {
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const name = cells[y * size + x]
        if (name === undefined) continue
        const index = y * size + x
        const tile = tiles?.[index]
        const light = skylight?.[index]
        const emission = blockLight?.[index]
        const matches = (index: number): boolean =>
          cells[index] === name &&
          tiles?.[index] === tile &&
          skylight?.[index] === light &&
          blockLight?.[index] === emission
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
          light,
          false,
          emission
        )
      }
  }
  const modelPoint = (value: number): number => value / 16 - 0.5
  const rotateQuadY = (start: number, x: number, z: number, angle: number): void => {
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    for (let i = start; i < positions.length; i += 3) {
      const dx = positions[i] - x
      const dz = positions[i + 2] - z
      positions[i] = x + dx * c - dz * s
      positions[i + 2] = z + dx * s + dz * c
      const nx = normals[i]
      const nz = normals[i + 2]
      normals[i] = nx * c - nz * s
      normals[i + 2] = nx * s + nz * c
    }
  }
  for (const block of cells) {
    if (isTerrainRail(block.name)) {
      const rail = terrainRail(block, neighborAt)
      const tile = tileForTexture?.(rail.texture) || tileForTexture?.(rail.alternate) ||
        tileForFace?.(block, 1, 1) || 0
      const anchor = [block.x, block.y, block.z]
      const light = skylightAt?.(block.x, block.y, block.z)
      const emission = blockLightAt?.(block.x, block.y, block.z)
      const start = positions.length
      for (const sign of [1, -1]) {
        // Use the sprite when the pack supplies it. Color-only mode draws a
        // pair of narrow rails instead of an opaque square over the block.
        const rectangles: [number, number, number, number][] = tile
          ? [[-0.5, -0.5, 0.5, 0.5]]
          : rail.corner
            ? [[-0.33, -0.33, 0.5, -0.25], [0.25, 0.25, 0.5, 0.33],
               [-0.33, -0.25, -0.25, 0.5], [0.25, 0.33, 0.33, 0.5]]
            : [[-0.5, -0.33, 0.5, -0.25], [-0.5, 0.25, 0.5, 0.33]]
        for (const bounds of rectangles)
          quad(anchor, 1, sign, modelPoint(1), bounds, block.name, textured ? tile : undefined, light, true, emission)
      }
      if (rail.raised) for (let i = start; i < positions.length; i += 3) {
        positions[i + 1] += 0.5 - (positions[i + 2] - block.z)
        normals[i + 1] *= Math.SQRT1_2
        normals[i + 2] = normals[i + 1]
      }
      if (rail.angle) rotateQuadY(start, block.x, block.z, rail.angle)
      continue
    }
    const bed = beds.get(block)
    if (bed) {
      const skin = tileForTexture?.(bed.skin)
      const anchor = [block.x, block.y, block.z]
      const light = skylightAt?.(block.x, block.y + 1, block.z)
      const emission = blockLightAt?.(block.x, block.y, block.z)
      bed.parts.forEach((bounds, part) => {
        forEachBlockShapeFace([bounds], (axis, sign, plane, left, bottom, right, top) => {
          if (part > 0 && axis === 1 && sign > 0) return
          if (part === 0 && bed.joined && axis === 2 && sign === (bed.head ? 1 : -1)) return
          const start = positions.length
          const legacyFace = axis === 1 ? 'top' : axis === 2 ? 'end' : 'side'
          const legacyTile = bed.skin.endsWith('/red')
            ? tileForTexture?.(`minecraft:bed_${bed.head ? 'head' : 'feet'}_${legacyFace}`)
            : undefined
          const tile = part === 0
            ? skin || tileForFace?.(block, axis, sign) || legacyTile
            : tileForTexture?.('minecraft:oak_planks')
          quad(
            anchor, axis, sign, modelPoint(plane),
            [modelPoint(left), modelPoint(bottom), modelPoint(right), modelPoint(top)],
            part === 0 ? block.name : 'minecraft:oak_planks', textured ? tile ?? 0 : undefined,
            light, true, emission
          )
          if (skin && part === 0) for (let i = 0; i < 4; i++) {
            const vertex = start + 3 * i
            const [u, v] = bedTextureUV(bed.head, axis, sign,
              (positions[vertex] - block.x + 0.5) * 16,
              (positions[vertex + 1] - block.y + 0.5) * 16,
              (positions[vertex + 2] - block.z + 0.5) * 16)
            const offset = blockUV.length - 8 + i * 2
            blockUV[offset] = u
            blockUV[offset + 1] = v
          }
          if (bed.angle) rotateQuadY(start, block.x, block.z, bed.angle)
        })
      })
      continue
    }
    const chest = chests.get(block)
    if (chest) {
      const halfSkin = chest.half ? tileForTexture?.(chest.skin + chest.half) : undefined
      const skin = halfSkin || tileForTexture?.(chest.skin)
      const skinName = halfSkin ? chest.skin + chest.half : chest.skin
      const anchor = [block.x, block.y, block.z]
      const light = skylightAt?.(block.x, block.y + 1, block.z)
      const seam = chest.half === '_left' ? -1 : chest.half === '_right' ? 1 : 0
      const partner = neighborAt(
        block.x + Math.round(Math.cos(chest.angle) * seam),
        block.y,
        block.z + Math.round(Math.sin(chest.angle) * seam)
      )
      const joinedWith = seam && partner && chests.get(partner)
      const joined =
        joinedWith &&
        joinedWith.skin === chest.skin &&
        joinedWith.angle === chest.angle &&
        joinedWith.half &&
        joinedWith.half !== chest.half
      for (const part of chest.parts) {
        forEachBlockShapeFace([part.bounds], (axis, sign, plane, left, bottom, right, top) => {
          // The lid and body meet without gaps. The latch's rear touches the chest.
          if (
            (part.kind === 'body' && axis === 1 && sign > 0) ||
            (part.kind === 'lid' && axis === 1 && sign < 0) ||
            (part.kind === 'latch' && axis === 2 && sign < 0) ||
            (joined && axis === 0 && sign === seam)
          )
            return
          const start = positions.length
          const faceTile = skin
            ? tileForTexture?.(chestFaceTileName(skinName, part.kind, axis, sign))
            : undefined
          quad(
            anchor,
            axis,
            sign,
            modelPoint(plane),
            [modelPoint(left), modelPoint(bottom), modelPoint(right), modelPoint(top)],
            block.name,
            textured ? faceTile || skin || tileForFace?.(block, axis, sign) || 0 : undefined,
            light,
            true,
            blockLightAt?.(block.x, block.y, block.z)
          )
          if (skin) {
            const uvStart = blockUV.length - 8
            const region = faceTile && chestFaceRegion(part.kind, axis, sign, !!halfSkin)
            for (let vertex = 0; vertex < 4; vertex++) {
              const i = start + vertex * 3
              const [u, v] = chestTextureUV(
                part,
                axis,
                sign,
                (positions[i] - block.x + 0.5) * 16,
                (positions[i + 1] - block.y + 0.5) * 16,
                (positions[i + 2] - block.z + 0.5) * 16,
                !!halfSkin
              )
              blockUV[uvStart + vertex * 2] = region
                ? ((u * 64 - region[0]) / region[2]) * 0.999
                : u
              blockUV[uvStart + vertex * 2 + 1] = region
                ? ((v * 64 - region[1]) / region[3]) * 0.999
                : v
            }
          }
          if (chest.angle) rotateQuadY(start, block.x, block.z, chest.angle)
        })
      }
      continue
    }
    const boxes = shapes.get(block)
    if (!boxes) continue
    const display = displayBlocks.get(block) ?? block
    const torch = isTerrainTorch(block.name)
    const wallTorch = torch && block.name.includes('wall_torch')
    const lantern = isTerrainLantern(block.name)
    const cauldron = /(?:^|[:_])cauldron$/.test(block.name)
    const signAngle = /(?:^|[:_])sign$/.test(block.name) ? terrainSignAngle(display) : 0
    const torchTexture = block.name.includes('redstone')
      ? blockStateFlag(display.state?.lit) === false || /(?:unlit_|_off$)/.test(block.name)
        ? 'redstone_torch_off'
        : 'redstone_torch'
      : block.name.includes('soul')
        ? 'soul_torch'
        : block.name.includes('copper')
          ? 'copper_torch'
          : 'torch'
    const torchTile = torch ? tileForTexture?.(`minecraft:${torchTexture}`) : undefined
    const anchor = [block.x, block.y, block.z]
    const flowerPot = isFlowerPot(block.name)
    const pottedPlant = flowerPot ? flowerPotPlant(block.name) : undefined
    const material = flowerPot ? 'minecraft:flower_pot' : terrainMaterialName(block.name)
    const path = isDirtPath(block.name)
    const pot = isDecoratedPot(block.name)
    const bars = isIronBars(block.name)
    const hopper = /^(?:minecraft:)?hopper$/.test(block.name)
    const anvil = /^(?:minecraft:)?(?:(?:chipped|damaged)_)?anvil$/.test(block.name)
    const doorAxis = block.name.endsWith('_door') ? (boxes[0][3] - boxes[0][0] === 3 ? 0 : 2) : -1
    forEachBlockShapeFace(boxes, (axis, sign, plane, left, bottom, right, top) => {
      const outside = !wallTorch && !signAngle && plane === (sign > 0 ? 16 : 0)
      const lightPoint = [...anchor]
      if (outside) {
        lightPoint[axis] += sign
        const adjacent = occupied.get(key(lightPoint[0], lightPoint[1], lightPoint[2]))
        if (path && axis !== 1 && adjacent && isDirtPath(adjacent.name)) return
        if (doorAxis >= 0 && axis === 1 && adjacent?.name === block.name) {
          const other = shapes.get(adjacent)?.[0]
          if (other && boxes[0].every((coord, i) => coord === other[i])) return
        }
        if (adjacent && !partial(adjacent)) {
          const adjacentTile = tileForFace?.(adjacent, axis, -sign) ?? 0
          if (
            fallbackOpacity(terrainMaterialName(adjacent.name)) === 1 &&
            !transparentTiles?.has(adjacentTile)
          )
            return
        }
      } else if (axis === 1 && sign > 0) lightPoint[1]++
      const insideCauldron =
        cauldron &&
        (axis === 1
          ? plane === 4 && sign > 0
          : plane === (sign > 0 ? 2 : 14) && (axis === 0 ? left : bottom) >= 4)
      const potNeck = pot && axis !== 1 && (axis === 0 ? left : bottom) >= 16
      const soil = flowerPot && axis === 1 && sign > 0 && plane === 4
      const stem =
        (pottedPlant === 'cactus' || pottedPlant === 'bamboo') &&
        (axis === 1 ? plane > 6 : (plane === 7 || plane === 9) && (axis === 0 ? left : bottom) >= 4)
      const stemTexture =
        pottedPlant === 'bamboo' ? 'bamboo_stalk' : axis === 1 ? 'cactus_top' : 'cactus_side'
      const hopperTexture = axis !== 1 || (sign > 0 && plane < 11)
        ? 'hopper_outside'
        : plane === 16 ? 'hopper_top' : 'hopper_inside'
      const modelTile = hopper
        ? tileForTexture?.(`minecraft:${hopperTexture}`) || tileForTexture?.('minecraft:hopper_outside')
        : anvil && axis === 1 && (plane !== 16 || sign < 0)
          ? tileForTexture?.('minecraft:anvil')
          : soil
        ? tileForTexture?.('minecraft:dirt')
        : stem
          ? tileForTexture?.(`minecraft:${stemTexture}`)
          : potNeck
            ? tileForTexture?.('minecraft:entity/decorated_pot/decorated_pot_base')
            : insideCauldron
              ? tileForTexture?.('minecraft:cauldron_inner')
              : torchTile
      const start = positions.length
      quad(
        anchor,
        axis,
        sign,
        modelPoint(plane),
        [modelPoint(left), modelPoint(bottom), modelPoint(right), modelPoint(top)],
        soil ? 'minecraft:dirt' : stem ? `minecraft:${pottedPlant}` : material,
        textured ? modelTile || tileForFace?.(display, axis, sign) || 0 : undefined,
        skylightAt?.(lightPoint[0], lightPoint[1], lightPoint[2]),
        true,
        faceBlockLight(block, lightPoint)
      )
      if ((doorAxis === 0 || doorAxis === 2) && textured) {
        const mirrored = (display.state?.hinge === 'right') !== (blockStateFlag(display.state?.open) === true)
        const box = boxes[0]
        const thicknessOrigin = box[doorAxis] / 16
        for (let i = 0; i < 4; i++) {
          const offset = blockUV.length - 8 + 2 * i
          const thickness = positions[start + 3 * i + doorAxis] - anchor[doorAxis] + 0.5 - thicknessOrigin
          if (axis === 1) {
            const width = doorAxis === 0 ? blockUV[offset + 1] : blockUV[offset]
            blockUV[offset] = mirrored ? 1 - width : width
            blockUV[offset + 1] = thickness + (sign < 0 ? 13 / 16 : 0)
          } else if (axis === doorAxis) {
            if (mirrored) blockUV[offset] = 1 - blockUV[offset]
          } else {
            blockUV[offset] = thickness + (sign > 0 ? 13 / 16 : 0)
          }
          // The shared atlas repeats greedy faces. An individual door panel
          // must stay inside its tile even at the outermost edge.
          blockUV[offset] *= 0.9999
          blockUV[offset + 1] *= 0.9999
        }
      }
      if (anvil && axis === 1 && textured &&
          ['east', 'west'].includes(String(display.state?.facing ?? display.direction))) {
        for (let i = blockUV.length - 8; i < blockUV.length; i += 2) {
          const u = blockUV[i]
          blockUV[i] = blockUV[i + 1]
          blockUV[i + 1] = 0.9999 - u
        }
      }
      if (bars && textured) {
        // Gaps are already modeled. Sample the opaque center bar rather than
        // cutting additional holes into the mesh with the planar sprite.
        for (let uv = blockUV.length - 8; uv < blockUV.length; uv += 2) {
          blockUV[uv] = (7.5 + blockUV[uv]) / 16
          if (axis === 1) blockUV[uv + 1] = (7.5 + blockUV[uv + 1]) / 16
        }
      }
      if (signAngle) rotateQuadY(start, block.x, block.z, signAngle)
      if (torch) {
        if (textured && axis === 1) {
          // Torch caps sample the head, not the middle of the block texture.
          const start = blockUV.length - 8
          for (let i = start; i < blockUV.length; i += 2) {
            blockUV[i + 1] = blockUV[i + 1] - 7 / 16 + (sign > 0 ? 6 : 13) / 16
          }
        }
        if (wallTorch) {
          const facing = ['north', 'east', 'south', 'west'].indexOf(
            String(display.state?.facing ?? display.direction ?? 'north')
          )
          const turn = (Math.max(0, facing) * Math.PI) / 2
          const c = Math.cos(Math.PI / 8),
            s = Math.sin(Math.PI / 8)
          const transform = (x: number, y: number, z: number, normal: boolean): number[] => {
            const ty = y * c + z * s + (normal ? 0 : 3.5 / 16 - 0.5)
            // Keep the tilted foot touching the backing wall without spilling
            // into the next picking cell.
            const tz = z * c - y * s + (normal ? 0 : 0.5 - c / 16)
            return [
              x * Math.cos(turn) - tz * Math.sin(turn),
              ty,
              x * Math.sin(turn) + tz * Math.cos(turn)
            ]
          }
          for (let i = positions.length - 12; i < positions.length; i += 3) {
            const p = transform(
              positions[i] - block.x,
              positions[i + 1] - block.y + 0.5,
              positions[i + 2] - block.z,
              false
            )
            positions[i] = p[0] + block.x
            positions[i + 1] = p[1] + block.y
            positions[i + 2] = p[2] + block.z
            const n = transform(normals[i], normals[i + 1], normals[i + 2], true)
            normals.splice(i, 3, ...n)
          }
        }
      }
      if (lantern && textured) {
        // The lantern sprite packs its body, cap and handle into different
        // regions, rather than covering the whole face of a voxel.
        const hanging = blockStateFlag(display.state?.hanging) === true
        const y = hanging ? 1 : 0
        const level = axis === 1 ? plane : axis === 0 ? (left + right) / 2 : (bottom + top) / 2
        const [modelX, modelTop, tileX, sideY, capY] =
          level <= y + 7
            ? [5, y + 7, 0, 2, 9]
            : level <= y + 9
              ? [6, y + 9, 1, 0, 10]
              : [7, hanging ? 16 : 11, 11, hanging ? 6 : 1, 10]
        for (let i = blockUV.length - 8; i < blockUV.length; i += 2) {
          blockUV[i] += (tileX - modelX) / 16
          blockUV[i + 1] += axis === 1 ? (capY - modelX) / 16 : (modelTop + sideY - 16) / 16
        }
      }
    })
    const id = block.name.slice(block.name.indexOf(':') + 1)
    const liquid =
      id === 'water_cauldron' || (id === 'cauldron' && Number(display.state?.level) > 0)
        ? 'water'
        : id === 'lava_cauldron'
          ? 'lava'
          : id === 'powder_snow_cauldron'
            ? 'powder_snow'
            : undefined
    if (liquid) {
      const level = Number(display.state?.level)
      const height = level === 1 ? 9 : level === 2 ? 12 : 15
      const contents = `minecraft:${liquid}`
      quad(
        anchor,
        1,
        1,
        modelPoint(height),
        [modelPoint(2), modelPoint(2), modelPoint(14), modelPoint(14)],
        contents,
        textured
          ? tileForTexture?.(`${contents}_still`) ||
              tileForFace?.({ ...display, name: contents }, 1, 1) ||
              0
          : undefined,
        skylightAt?.(block.x, block.y + 1, block.z),
        true,
        blockLightAt?.(block.x, block.y, block.z)
      )
    }
  }
  for (const { block, model, potted } of plants) {
    const { x, y, z, name } = block
    // Older map records lack the half state. The observed lower half also
    // counts when it lives across the vertical chunk boundary.
    const below = occupied.get(key(x, y - 1, z))
    const upper =
      block.state?.half === 'upper' ||
      (block.state?.half !== 'lower' && !!below && crossPlant(below.name) === model)
    const tile =
      plantTextureNames(block, model, upper)
        .map((name) => tileForTexture?.(name))
        .find((tile) => tile !== undefined && tile !== 0) ?? 0
    const halfWidth = potted ? 0.338 : tile ? 0.45 : model.halfWidth
    const baseY = potted ? y - 0.25 : y - 0.5
    const height = potted
      ? tile
        ? 0.75
        : Math.min(0.75, model.height)
      : tile
        ? 1
        : model.crop
          ? ((cropAge(block, model) + 2) / ((model.stages?.length ?? 1) + 2))
          : model.height
    const indices = blendedTiles?.has(tile) ? blendedIndices : opaqueIndices
    const light = skylightAt?.(x, y, z)
    const emission = blockLightAt?.(x, y, z)
    // Vanilla crops have four parallel, inset planes instead of a single X.
    const planes = model.crop
      ? [
          [1, 0, -0.25],
          [1, 0, 0.25],
          [0, 1, -0.25],
          [0, 1, 0.25]
        ]
      : [
          [1, 1, 0],
          [1, -1, 0]
        ]
    const cards = isCobweb(name) && !tile ? webStrands : [plantCorners]
    for (const [dx, dz, offset] of planes) for (const corners of cards) {
      const base = positions.length / 3
      for (const [side, top] of corners) {
        positions.push(
          x + side * halfWidth * dx + (dx === 0 ? offset : 0),
          baseY + top * height,
          z + side * halfWidth * dz + (dz === 0 ? offset : 0)
        )
        // Minecraft shades crossed plants like up-facing faces on both sides.
        normals.push(0, 1, 0)
        if (textured) {
          blockUV.push((side + 1) / 2, 1 - top)
          blockTile.push(tile)
        }
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
      indices.push(base + 2, base + 1, base, base + 3, base + 2, base)
      materials.push(potted ? `minecraft:${potted}` : name)
      opacities.push(1)
      if (light !== undefined) skylightLevels.push(light)
      if (emission !== undefined) blockLightLevels.push(emission)
    }
    // The sunflower's top sprite contains its stem/leaves. Its colored flower
    // head is a separate front/back sprite in vanilla and legacy packs.
    if (upper && name.slice(name.indexOf(':') + 1) === 'sunflower') {
      for (const sign of [1, -1]) {
        const face = sign > 0 ? 'front' : 'back'
        const headTile =
          tileForTexture?.(`minecraft:sunflower_${face}`) ||
          tileForTexture?.(`minecraft:double_plant_sunflower_${face}`)
        if (!headTile) continue
        const base = positions.length / 3
        const corners = sign > 0 ? plantCorners : [...plantCorners].reverse()
        for (const [side, top] of corners) {
          positions.push(x + side * 0.35, y - 0.1 + top * 0.55, z + 0.1)
          normals.push(0, 0, sign)
          blockUV.push((side + 1) / 2, 1 - top)
          blockTile.push(headTile)
        }
        const indices = blendedTiles?.has(headTile) ? blendedIndices : opaqueIndices
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
        materials.push(name)
        opacities.push(1)
        if (light !== undefined) skylightLevels.push(light)
        if (emission !== undefined) blockLightLevels.push(emission)
      }
    }
  }
  // WebGL 2 reserves index 65535 for fixed-index primitive restart.
  const IndexArray = positions.length / 3 <= 65535 ? Uint16Array : Uint32Array
  const indices = new IndexArray(opaqueIndices.length + blendedIndices.length)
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
    blockLightLevels,
    blockUV: new Float32Array(blockUV),
    blockTile: new Float32Array(blockTile)
  }
}
