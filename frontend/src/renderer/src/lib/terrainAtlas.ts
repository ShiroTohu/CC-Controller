import { CanvasTexture, MeshDepthMaterial, NearestFilter, SRGBColorSpace } from 'three'
import type { MeshStandardMaterial, Vector4 } from 'three'
import type { BlockData } from '../components/BlockData'
import { terrainMaterialName } from './terrainMeshing'
import { skyTextureFromImage } from './skyTextures'
import { animationFrameAt, MAX_FLUID_FRAMES } from './textureAnimation'

const TILE_SIZE = 32
const TILE_STRIDE = TILE_SIZE + 2
const fluidBlocks = new Set(['minecraft:water', 'minecraft:lava'])
const fluidTextures = new Set([...fluidBlocks].flatMap((id) => [id, `${id}_still`, `${id}_flow`]))
const stripTextures = new Set(['minecraft:magma', 'minecraft:magma_block', ...fluidTextures])

type Rgb = readonly [red: number, green: number, blue: number]
const plainsWater: Rgb = [0x3f, 0x76, 0xe4]
const plainsFoliage: Rgb = [0x77, 0xab, 0x2f]
const plainsGrass: Rgb = [0x91, 0xbd, 0x59]
const textureTints = new Map<string, Rgb>([
  ['minecraft:water', plainsWater],
  ['minecraft:water_still', plainsWater],
  ['minecraft:water_flow', plainsWater],
  ['minecraft:grass_block_top', plainsGrass],
  ['minecraft:fern', plainsGrass],
  ['minecraft:large_fern_bottom', plainsGrass],
  ['minecraft:large_fern_top', plainsGrass],
  ['minecraft:sugar_cane', plainsGrass],
  ['minecraft:short_grass', plainsGrass],
  ['minecraft:tall_grass_bottom', plainsGrass],
  ['minecraft:tall_grass_top', plainsGrass],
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
  fluidAnimations: FluidAnimation[]
}

interface FluidAnimation {
  tile: number
  frames: number[]
  endTicks: number[]
  interpolate: boolean
}

export async function loadTerrainAtlas(zip: ArrayBuffer): Promise<TerrainAtlas> {
  const { readStaticBlockTexture, readFluidTexture, readSkyTexture, scanResourcePack } =
    await import('./resourcePackArchive')
  const canvas = document.createElement('canvas')
  const tiles = new Map<string, number>()
  const transparentTiles = new Set<number>()
  const blendedTiles = new Set<number>()
  const sky: TerrainAtlas['sky'] = {}
  const fluidAnimations: FluidAnimation[] = []
  let columns = 1
  await scanResourcePack(zip, async (textures, skyEntries, metadataFor) => {
    // Tile zero is reserved for blocks that use the original map colors.
    let nextFrameTile = textures.size + 1
    const animatedEntries = [...fluidTextures].filter((name) => {
      const entry = textures.get(name)
      return entry && metadataFor(entry)
    })
    columns = Math.ceil(Math.sqrt(nextFrameTile + animatedEntries.length * (MAX_FLUID_FRAMES - 1)))
    canvas.width = canvas.height = columns * TILE_STRIDE
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Could not build the resource pack texture atlas.')
    context.imageSmoothingEnabled = false
    const drawTile = (
      image: ImageBitmap,
      tile: number,
      tint: Rgb | undefined,
      left = 0,
      top = 0,
      width = image.width,
      height = image.height
    ): { transparent: boolean; blended: boolean } => {
      const x = (tile % columns) * TILE_STRIDE + 1
      const y = Math.floor(tile / columns) * TILE_STRIDE + 1
      context.drawImage(image, left, top, width, height, x, y, TILE_SIZE, TILE_SIZE)
      const pixels = context.getImageData(x, y, TILE_SIZE, TILE_SIZE)
      if (tint && tintGrayscale(pixels.data, tint)) context.putImageData(pixels, x, y)
      const { data } = pixels
      let transparent = false
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] === 255) continue
        transparent = true
        if (data[i] > 0) return { transparent, blended: true }
      }
      return { transparent, blended: false }
    }

    for (const [name, entry] of textures) {
      const tile = tiles.size + 1
      const tint = textureTints.get(name)
      const animated = fluidTextures.has(name)
        ? await readFluidTexture(entry, metadataFor(entry))
        : null
      if (animated) {
        const drawnTiles = new Map<number, number>()
        const frames: number[] = []
        const endTicks: number[] = []
        let ticks = 0
        try {
          for (const frame of animated.frames) {
            let frameTile = drawnTiles.get(frame.index)
            if (frameTile === undefined) {
              frameTile = drawnTiles.size ? nextFrameTile++ : tile
              const { image, width, height, columns } = animated
              const opacity = drawTile(
                image,
                frameTile,
                tint,
                (frame.index % columns) * width,
                Math.floor(frame.index / columns) * height,
                width,
                height
              )
              if (opacity.transparent) transparentTiles.add(tile)
              if (opacity.blended || (opacity.transparent && animated.interpolate))
                blendedTiles.add(tile)
              drawnTiles.set(frame.index, frameTile)
            }
            frames.push(frameTile)
            ticks += frame.ticks
            endTicks.push(ticks)
          }
        } finally {
          animated.image.close()
        }
        if (drawnTiles.size > 1)
          fluidAnimations.push({ tile, frames, endTicks, interpolate: animated.interpolate })
      } else {
        // For static strips (including magma), keep the first frame.
        const image = await readStaticBlockTexture(entry, stripTextures.has(name))
        if (!image) continue
        try {
          const opacity = drawTile(image, tile, tint)
          if (opacity.transparent) transparentTiles.add(tile)
          if (opacity.blended) blendedTiles.add(tile)
        } finally {
          image.close()
        }
      }
      tiles.set(name, tile)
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
  return { texture, tiles, transparentTiles, blendedTiles, columns, sky, fluidAnimations }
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
  atlas: Pick<TerrainAtlas, 'tiles'>,
  { name, direction, state }: BlockData,
  axis: number,
  sign: number
): number {
  const id = terrainMaterialName(name.includes(':') ? name : `minecraft:${name}`)
  const tiles = atlas.tiles
  const tile = (suffix: string): number | undefined => tiles.get(id + suffix)
  if (fluidBlocks.has(id)) return tile('') ?? tile('_still') ?? tile('_flow') ?? 0
  if (id.endsWith('_door')) {
    const panel = tile(state?.half === 'upper' ? '_top' : '_bottom')
    if (panel) return panel
  }
  const face = (sign > 0 ? positiveSide : negativeSide)[axis]
  const front =
    (state?.facing ?? direction) === face
      ? ((state?.lit === true ? tile('_front_on') : undefined) ?? tile('_front'))
      : undefined
  if (front) return front
  const pillarAxis = state?.axis
  if (pillarAxis === 'x' || pillarAxis === 'y' || pillarAxis === 'z') {
    if ('xyz'[axis] === pillarAxis) {
      const end = tile('_end') ?? tile('_top') ?? tile('_bottom')
      if (end) return end
    }
  } else if (axis === 1) {
    if (sign < 0 && bottomDirt.has(id)) return tiles.get('minecraft:dirt') ?? 0
    const vertical = tile(sign > 0 ? '_top' : '_bottom') ?? tile('_end') ?? tile('_top')
    if (vertical) return vertical
  }
  const alias = id === 'minecraft:magma_block' ? tiles.get('minecraft:magma') : undefined
  const own = tile('_side') ?? (state?.lit === true ? tile('_on') : undefined) ?? tile('') ?? alias
  if (own) return own
  const base = id.replace(/_(?:slab|stairs|fence_gate|fence|wall|pane)$/, '')
  if (base === id) return 0
  return (
    (axis === 1 ? tiles.get(`${base}_top`) : undefined) ??
    tiles.get(`${base}_side`) ??
    tiles.get(base) ??
    tiles.get(`${base}_planks`) ??
    0
  )
}

export function updateFluidFrames(atlas: TerrainAtlas, uniforms: Vector4[], ticks: number): void {
  atlas.fluidAnimations.forEach(({ tile, frames, endTicks, interpolate }, i) => {
    const position = ticks % endTicks[endTicks.length - 1]
    const frame = animationFrameAt(position, endTicks)
    const start = endTicks[frame - 1] ?? 0
    const blend = interpolate ? (position - start) / (endTicks[frame] - start) : 0
    uniforms[i].set(tile, frames[frame], frames[(frame + 1) % frames.length], blend)
  })
}

export function configureTerrainMaterial(
  material: MeshStandardMaterial | MeshDepthMaterial,
  atlas: TerrainAtlas | null,
  fluidFrames: Vector4[],
  caveShading = false
): void {
  const depth = material instanceof MeshDepthMaterial
  if (!depth && atlas) {
    // Discard clear pixels before the depth write, including in the faded terrain layer.
    material.alphaTest = 0.0001
  }
  const animationCount = fluidFrames.length
  const textureChunk = depth ? '#include <map_fragment>' : '#include <color_fragment>'
  material.customProgramCacheKey = () =>
    `terrain-${depth}-${Boolean(atlas)}-${animationCount}-${caveShading}`
  material.onBeforeCompile = (shader) => {
    if (depth) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute float shadowCaster;\nvarying float vShadowCaster;'
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvShadowCaster = shadowCaster;'
        )
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vShadowCaster;')
        .replace(
          '#include <alphatest_fragment>',
          'if (vShadowCaster < 0.5 || diffuseColor.a < 0.5) discard;'
        )
    }
    if (caveShading) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float skylight;
           varying float vSkylight;
           varying float vCaveFill;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vSkylight = skylight;
           vCaveFill = 0.24 + 0.06 * normal.y;`
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying float vSkylight;\nvarying float vCaveFill;'
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
           float directExposure = smoothstep(0.34, 1.0, vSkylight);
           reflectedLight.directDiffuse *= directExposure;
           reflectedLight.directSpecular *= directExposure;
           reflectedLight.indirectDiffuse = mix(
             vCaveFill * BRDF_Lambert(material.diffuseColor),
             reflectedLight.indirectDiffuse,
             vSkylight
           );
           reflectedLight.indirectSpecular *= vSkylight;`
        )
    }
    if (!atlas) return
    shader.uniforms.terrainAtlas = { value: atlas.texture }
    shader.uniforms.terrainColumns = { value: atlas.columns }
    if (animationCount) shader.uniforms.terrainFluids = { value: fluidFrames }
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
          varying float vBlockTile;
          ${animationCount ? `uniform vec4 terrainFluids[${animationCount}];` : ''}
          vec4 sampleTerrainTile(float tile) {
            vec2 cell = vec2(mod(tile, terrainColumns), floor(tile / terrainColumns));
            vec2 pixel = cell * ${TILE_STRIDE}.0 + 1.0 + fract(vBlockUV) * ${TILE_SIZE}.0;
            return texture2D(terrainAtlas, pixel / (terrainColumns * ${TILE_STRIDE}.0));
          }`
      )
      .replace(
        textureChunk,
        `${textureChunk}
          float tile = floor(vBlockTile + 0.5);
          if (tile > 0.0) {
            ${
              animationCount
                ? `
            vec4 animation = vec4(tile, tile, tile, 0.0);
            for (int i = 0; i < ${animationCount}; i++) {
              if (terrainFluids[i].x == tile) {
                animation = terrainFluids[i];
                break;
              }
            }
            vec4 texel = sampleTerrainTile(animation.y);
            if (animation.w > 0.0)
              texel = mix(texel, sampleTerrainTile(animation.z), animation.w);
            `
                : 'vec4 texel = sampleTerrainTile(tile);'
            }
           diffuseColor = vec4(texel.rgb, diffuseColor.a * texel.a);
         }`
      )
  }
}
