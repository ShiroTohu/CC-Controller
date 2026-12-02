import { CanvasTexture, NearestFilter, SRGBColorSpace } from 'three'
import type { MeshStandardMaterial } from 'three'
import type { BlockData } from '../components/BlockData'
import { terrainMaterialName } from './terrainMeshing'

const TILE_SIZE = 32
const TILE_STRIDE = TILE_SIZE + 2
const fluidBlocks = new Set(['minecraft:water', 'minecraft:lava'])
const fluidTextures = new Set([...fluidBlocks].flatMap((id) => [id, `${id}_still`, `${id}_flow`]))

export interface TerrainAtlas {
  texture: CanvasTexture
  tiles: ReadonlyMap<string, number>
  transparentTiles: ReadonlySet<number>
  blendedTiles: ReadonlySet<number>
  columns: number
}

export async function loadTerrainAtlas(zip: ArrayBuffer): Promise<TerrainAtlas> {
  const { readStaticBlockTexture, scanResourcePack } = await import('./resourcePackArchive')
  const canvas = document.createElement('canvas')
  const tiles = new Map<string, number>()
  const transparentTiles = new Set<number>()
  const blendedTiles = new Set<number>()
  let columns = 1
  await scanResourcePack(zip, async (textures) => {
    // Tile zero is reserved for blocks that use the original map colors.
    columns = Math.ceil(Math.sqrt(textures.size + 1))
    canvas.width = canvas.height = columns * TILE_STRIDE
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Could not build the resource pack texture atlas.')
    context.imageSmoothingEnabled = false
    for (const [name, entry] of textures) {
      // Java fluid textures are often vertical strips. Use the top frame as a static tile.
      const image = await readStaticBlockTexture(entry, fluidTextures.has(name))
      if (!image) continue
      const tile = tiles.size + 1
      const x = (tile % columns) * TILE_STRIDE + 1
      const y = Math.floor(tile / columns) * TILE_STRIDE + 1
      context.drawImage(image, x, y, TILE_SIZE, TILE_SIZE)
      image.close()
      tiles.set(name, tile)
      const { data } = context.getImageData(x, y, TILE_SIZE, TILE_SIZE)
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] === 255) continue
        transparentTiles.add(tile)
        if (data[i] > 0) {
          blendedTiles.add(tile)
          break
        }
      }
    }
  })
  if (!tiles.size)
    throw new Error('This pack does not contain any supported static block textures.')
  const texture = new CanvasTexture(canvas)
  texture.flipY = false
  texture.colorSpace = SRGBColorSpace
  texture.magFilter = NearestFilter
  texture.minFilter = NearestFilter
  texture.generateMipmaps = false
  return { texture, tiles, transparentTiles, blendedTiles, columns }
}

const bottomDirt = new Set(['minecraft:grass_block', 'minecraft:mycelium', 'minecraft:podzol'])
const positiveSide = ['east', 'up', 'south']
const negativeSide = ['west', 'down', 'north']

export function terrainFaceTile(
  atlas: TerrainAtlas,
  { name, direction }: BlockData,
  axis: number,
  sign: number
): number {
  const id = terrainMaterialName(name.includes(':') ? name : `minecraft:${name}`)
  const tiles = atlas.tiles
  const tile = (suffix: string): number | undefined => tiles.get(id + suffix)
  if (fluidBlocks.has(id)) return tile('') ?? tile('_still') ?? tile('_flow') ?? 0
  const face = (sign > 0 ? positiveSide : negativeSide)[axis]
  const front = direction === face ? tile('_front') : undefined
  if (front) return front
  if (axis === 1) {
    if (sign < 0 && bottomDirt.has(id)) return tiles.get('minecraft:dirt') ?? 0
    const vertical = tile(sign > 0 ? '_top' : '_bottom') ?? tile('_end') ?? tile('_top')
    if (vertical) return vertical
  }
  return tile('_side') ?? tile('') ?? 0
}

export function applyTerrainAtlas(material: MeshStandardMaterial, atlas: TerrainAtlas): void {
  // Discard clear pixels before the depth write, including in the faded terrain layer.
  material.alphaTest = 0.0001
  material.onBeforeCompile = (shader) => {
    shader.uniforms.terrainAtlas = { value: atlas.texture }
    shader.uniforms.terrainColumns = { value: atlas.columns }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute vec2 blockUV;
         attribute float blockTile;
         varying vec2 vBlockUV;
         varying float vBlockTile;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vBlockUV = blockUV;
         vBlockTile = blockTile;`
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform sampler2D terrainAtlas;
         uniform float terrainColumns;
         varying vec2 vBlockUV;
         varying float vBlockTile;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float tile = floor(vBlockTile + 0.5);
         if (tile > 0.0) {
           vec2 cell = vec2(mod(tile, terrainColumns), floor(tile / terrainColumns));
           vec2 pixel = cell * ${TILE_STRIDE}.0 + 1.0 + fract(vBlockUV) * ${TILE_SIZE}.0;
           vec4 texel = texture2D(terrainAtlas, pixel / (terrainColumns * ${TILE_STRIDE}.0));
           diffuseColor = vec4(texel.rgb, diffuseColor.a * texel.a);
         }`
      )
  }
}
