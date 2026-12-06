import { Box3, BufferAttribute, Color, Sphere } from 'three'
import type { BlockData, BlockState } from '../components/BlockData'
import { meshTerrain, terrainCastsShadow } from './terrainMeshing'
import type { TerrainChunk } from './terrainMeshing'
import { terrainFaceTile } from './terrainAtlas'
import type { TerrainAtlas } from './terrainAtlas'
import type { SkylightRegion, SkylightSnapshot } from './terrainSkylight'
import type { BlockLightRegion, BlockLightSnapshot } from './terrainBlockLight'
import { blockForRendering } from './blockState'
import { terrainPlantColor } from './terrainPlants'

export type MeshAtlas = Pick<TerrainAtlas, 'tiles' | 'transparentTiles' | 'blendedTiles'>
export interface MeshInput {
  chunk: TerrainChunk
  atlas: MeshAtlas | null
  skylight?: SkylightRegion
  blockLight?: BlockLightRegion
}

export type PackedBlocks = [number, Int32Array, [string, string | null, BlockState?][]]
export interface MeshRequest {
  chunk: { key: string; blocks: number; neighbors: number[]; air?: ReadonlySet<string> }
  added: PackedBlocks[]
  removed: number[]
  atlas?: MeshAtlas | null
  skylight?: SkylightSnapshot
  blockLight?: BlockLightSnapshot
}

const renderedGroups = new WeakMap<BlockData[], BlockData[]>()
function renderedBlocks(blocks: BlockData[]): BlockData[] {
  const cached = renderedGroups.get(blocks)
  if (cached) return cached
  const rendered = blocks.some((block) => block.manual_state)
    ? blocks.map(blockForRendering)
    : blocks
  renderedGroups.set(blocks, rendered)
  return rendered
}

export function buildTerrainMesh({ chunk, atlas, skylight, blockLight }: MeshInput) {
  const rendered = {
    ...chunk,
    blocks: renderedBlocks(chunk.blocks),
    neighbors: chunk.neighbors.map(renderedBlocks)
  }
  const { materials, opacities, skylightLevels, blockLightLevels, ...mesh } = meshTerrain(
    rendered,
    {
      tileForFace: atlas
        ? (block, axis, sign) => terrainFaceTile(atlas, block, axis, sign)
        : undefined,
      tileForTexture: atlas ? (name) => atlas.tiles.get(name) : undefined,
      transparentTiles: atlas?.transparentTiles,
      blendedTiles: atlas?.blendedTiles,
      skylightAt: skylight?.sampler(),
      blockLightAt: blockLight?.sampler()
    }
  )
  const vertices = mesh.positions.length / 3
  const colors = new Float32Array(vertices * 4)
  const shadowCasters = new Uint8Array(vertices)
  const light = skylight && new Uint8Array(vertices)
  const emittedLight = blockLight && new Uint8Array(vertices)
  const color = new Color()
  materials.forEach((name, quad) => {
    blockColor(name, color)
    const castsShadow = terrainCastsShadow(name, opacities[quad])
    for (let vertex = quad * 4; vertex < quad * 4 + 4; vertex++) {
      color.toArray(colors, vertex * 4)
      colors[vertex * 4 + 3] = opacities[quad]
      shadowCasters[vertex] = Number(castsShadow)
      if (light) light[vertex] = skylightLevels[quad]
      if (emittedLight) emittedLight[vertex] = blockLightLevels[quad]
    }
  })
  const bounds = new Box3().setFromBufferAttribute(new BufferAttribute(mesh.positions, 3))
  const sphere = bounds.getBoundingSphere(new Sphere())
  return {
    ...mesh,
    colors,
    shadowCasters,
    light,
    blockLight: emittedLight,
    min: bounds.min.toArray(),
    max: bounds.max.toArray(),
    center: sphere.center.toArray(),
    radius: sphere.radius
  }
}

export type TerrainMeshData = ReturnType<typeof buildTerrainMesh>

const modelColors = new Map([
  ['water', '#3f76e4'],
  ['lava', '#f97a16'],
  ['powder_snow', '#e7f2f5'],
  ['cauldron', '#4b474a'],
  ['water_cauldron', '#4b474a'],
  ['lava_cauldron', '#4b474a'],
  ['powder_snow_cauldron', '#4b474a'],
  ['dirt_path', '#896835'],
  ['grass_path', '#896835'],
  ['decorated_pot', '#a3654d'],
  ['flower_pot', '#a15440'],
  ['iron_bars', '#8d8b8b'],
  ['chest', '#a76f35'],
  ['trapped_chest', '#985731'],
  ['ender_chest', '#28484b']
])
const blockColors = new Map<string, Color>()
export function blockColor(name: string, color: Color): Color {
  let cached = blockColors.get(name)
  if (!cached) {
    let hash = 0
    for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash)
    cached = new Color(
      terrainPlantColor(name) ??
        modelColors.get(name.replace(/^minecraft:/, '')) ??
        `hsl(${Math.abs(hash) % 360}, 70%, 60%)`
    )
    blockColors.set(name, cached)
  }
  return color.copy(cached)
}

export function unpackBlocks(data: Int32Array, styles: PackedBlocks[2]): BlockData[] {
  const blocks: BlockData[] = []
  for (let i = 0; i < data.length; i += 4) {
    const [name, direction, state] = styles[data[i + 3]]
    blocks.push({ x: data[i], y: data[i + 1], z: data[i + 2], name, direction, state })
  }
  return blocks
}
