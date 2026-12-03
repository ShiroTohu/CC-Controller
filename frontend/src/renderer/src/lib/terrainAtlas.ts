import { CanvasTexture, NearestFilter, SRGBColorSpace } from 'three'
import type { MeshStandardMaterial } from 'three'
import type { BlockData } from '../components/BlockData'
import { terrainMaterialName } from './terrainMeshing'
import { skyTextureFromImage } from './skyTextures'

const TILE_SIZE = 32
const TILE_STRIDE = TILE_SIZE + 2
const fluidBlocks = new Set(['minecraft:water', 'minecraft:lava'])
const stripTextures = new Set([
  'minecraft:magma',
  'minecraft:magma_block',
  ...[...fluidBlocks].flatMap((id) => [id, `${id}_still`, `${id}_flow`])
])

type Rgb = readonly [red: number, green: number, blue: number]
const plainsWater: Rgb = [0x3f, 0x76, 0xe4]
const plainsFoliage: Rgb = [0x77, 0xab, 0x2f]
const textureTints = new Map<string, Rgb>([
  ['minecraft:water', plainsWater],
  ['minecraft:water_still', plainsWater],
  ['minecraft:water_flow', plainsWater],
  ['minecraft:grass_block_top', [0x91, 0xbd, 0x59]],
  ['minecraft:oak_leaves', plainsFoliage],
  ['minecraft:jungle_leaves', plainsFoliage],
  ['minecraft:acacia_leaves', plainsFoliage],
  ['minecraft:dark_oak_leaves', plainsFoliage],
  ['minecraft:vine', plainsFoliage],
  ['minecraft:spruce_leaves', [0x61, 0x99, 0x61]],
  ['minecraft:birch_leaves', [0x80, 0xa7, 0x55]],
  ['minecraft:mangrove_leaves', [0x92, 0xc6, 0x48]]
])

function tintGrayscale(data: Uint8ClampedArray, [red, green, blue]: Rgb): boolean {
  // Leave packs that supply their own color as authored.
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] && (data[i] !== data[i + 1] || data[i] !== data[i + 2])) return false
  }
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (data[i] * red) / 255
    data[i + 1] = (data[i + 1] * green) / 255
    data[i + 2] = (data[i + 2] * blue) / 255
  }
  return true
}

export interface TerrainAtlas {
  texture: CanvasTexture
  tiles: ReadonlyMap<string, number>
  transparentTiles: ReadonlySet<number>
  blendedTiles: ReadonlySet<number>
  columns: number
  sky: { sun?: CanvasTexture; moon?: CanvasTexture }
}

export async function loadTerrainAtlas(zip: ArrayBuffer): Promise<TerrainAtlas> {
  const { readStaticBlockTexture, readSkyTexture, scanResourcePack } = await import(
    './resourcePackArchive'
  )
  const canvas = document.createElement('canvas')
  const tiles = new Map<string, number>()
  const transparentTiles = new Set<number>()
  const blendedTiles = new Set<number>()
  const sky: TerrainAtlas['sky'] = {}
  let columns = 1
  await scanResourcePack(zip, async (textures, skyEntries) => {
    // Tile zero is reserved for blocks that use the original map colors.
    columns = Math.ceil(Math.sqrt(textures.size + 1))
    canvas.width = canvas.height = columns * TILE_STRIDE
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Could not build the resource pack texture atlas.')
    context.imageSmoothingEnabled = false
    for (const [name, entry] of textures) {
      // Some Java textures are vertical strips. Use the top frame as a static tile.
      const image = await readStaticBlockTexture(entry, stripTextures.has(name))
      if (!image) continue
      const tile = tiles.size + 1
      const x = (tile % columns) * TILE_STRIDE + 1
      const y = Math.floor(tile / columns) * TILE_STRIDE + 1
      context.drawImage(image, x, y, TILE_SIZE, TILE_SIZE)
      image.close()
      tiles.set(name, tile)
      const pixels = context.getImageData(x, y, TILE_SIZE, TILE_SIZE)
      const tint = textureTints.get(name)
      if (tint && tintGrayscale(pixels.data, tint)) context.putImageData(pixels, x, y)
      const { data } = pixels
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] === 255) continue
        transparentTiles.add(tile)
        if (data[i] > 0) {
          blendedTiles.add(tile)
          break
        }
      }
    }
    if (!tiles.size)
      throw new Error('This pack does not contain any supported static block textures.')

    sky.sun = skyTextureFromImage(
      (await readSkyTexture(skyEntries.get('sun'))) ??
        (await readSkyTexture(skyEntries.get('legacySun')))
    )
    sky.moon = skyTextureFromImage(
      (await readSkyTexture(skyEntries.get('moon'))) ??
        (await readSkyTexture(skyEntries.get('moonPhases'), true))
    )
  })
  const texture = new CanvasTexture(canvas)
  texture.flipY = false
  texture.colorSpace = SRGBColorSpace
  texture.magFilter = NearestFilter
  texture.minFilter = NearestFilter
  texture.generateMipmaps = false
  return { texture, tiles, transparentTiles, blendedTiles, columns, sky }
}

export function disposeTerrainAtlas(atlas: TerrainAtlas | null): void {
  if (!atlas) return
  atlas.texture.dispose()
  atlas.sky.sun?.dispose()
  atlas.sky.moon?.dispose()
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
  const alias = id === 'minecraft:magma_block' ? tiles.get('minecraft:magma') : undefined
  return tile('_side') ?? tile('') ?? alias ?? 0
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
