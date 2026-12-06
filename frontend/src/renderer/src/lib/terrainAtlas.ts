import { CanvasTexture, MeshDepthMaterial, NearestFilter, SRGBColorSpace } from 'three'
import type { MeshStandardMaterial, Vector2, Vector4 } from 'three'
import { skyTextureFromImage } from './skyTextures'
import { animationFrameAt, MAX_FLUID_FRAMES } from './textureAnimation'
import { tintTerrainPixels } from './terrainTextures'
import { isTerrainLantern } from './terrainBlockShapes'
import { chestSkinFaces } from './terrainChests'
export { terrainFaceTile } from './terrainTextures'

export const TILE_SIZE = 32
export const TILE_STRIDE = TILE_SIZE + 2
const fluidBlocks = new Set(['minecraft:water', 'minecraft:lava'])
const fluidTextures = new Set([...fluidBlocks].flatMap((id) => [id, `${id}_still`, `${id}_flow`]))
const stripTextures = new Set(['minecraft:magma', 'minecraft:magma_block', ...fluidTextures])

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
    const chestCuts = new Map(
      [...textures.keys()]
        .filter((name) => name.startsWith('minecraft:entity/chest/'))
        .map((name) => [name, chestSkinFaces(name)])
    )
    // Tile zero is reserved for blocks that use the original map colors.
    let nextFrameTile =
      textures.size + 1 + [...chestCuts.values()].reduce((sum, faces) => sum + faces.length, 0)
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
      name: string,
      left = 0,
      top = 0,
      width = image.width,
      height = image.height
    ): { transparent: boolean; blended: boolean } => {
      const x = (tile % columns) * TILE_STRIDE + 1
      const y = Math.floor(tile / columns) * TILE_STRIDE + 1
      context.drawImage(image, left, top, width, height, x, y, TILE_SIZE, TILE_SIZE)
      const pixels = context.getImageData(x, y, TILE_SIZE, TILE_SIZE)
      if (tintTerrainPixels(pixels.data, name)) context.putImageData(pixels, x, y)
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
                name,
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
        // These texture strips use a static first frame in the viewport.
        const image = await readStaticBlockTexture(
          entry,
          stripTextures.has(name) || isTerrainLantern(name)
        )
        if (!image) continue
        try {
          // Use the clay panel on the pot entity sheet for its cap and neck.
          const scale = image.width / 32
          const opacity =
            name === 'minecraft:entity/decorated_pot/decorated_pot_base'
              ? drawTile(image, tile, name, 0, 13 * scale, 14 * scale, 14 * scale)
              : drawTile(image, tile, name)
          if (opacity.transparent) transparentTiles.add(tile)
          if (opacity.blended) blendedTiles.add(tile)
          const cuts = chestCuts.get(name)
          if (cuts) {
            const scale = image.width / 64
            cuts.forEach(({ name: face, region: [x, y, w, h] }, index) => {
              const faceTile = tile + index + 1
              const opacity = drawTile(
                image,
                faceTile,
                face,
                x * scale,
                y * scale,
                w * scale,
                h * scale
              )
              tiles.set(face, faceTile)
              if (opacity.transparent) transparentTiles.add(faceTile)
              if (opacity.blended) blendedTiles.add(faceTile)
            })
          }
        } finally {
          image.close()
        }
      }
      tiles.set(name, tile)
    }
    // Vanilla draws the tinted cutout overlay over the untinted dirt side.
    // Composite in the atlas so geometry still needs just one face/tile.
    const side = tiles.get('minecraft:grass_block_side')
    const overlay = tiles.get('minecraft:grass_block_side_overlay')
    if (side !== undefined && overlay !== undefined) {
      const x = (side % columns) * TILE_STRIDE + 1
      const y = Math.floor(side / columns) * TILE_STRIDE + 1
      const ox = (overlay % columns) * TILE_STRIDE + 1
      const oy = Math.floor(overlay / columns) * TILE_STRIDE + 1
      context.drawImage(canvas, ox, oy, TILE_SIZE, TILE_SIZE, x, y, TILE_SIZE, TILE_SIZE)
      const { data } = context.getImageData(x, y, TILE_SIZE, TILE_SIZE)
      transparentTiles.delete(side)
      blendedTiles.delete(side)
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] < 255) transparentTiles.add(side)
        if (data[i] > 0 && data[i] < 255) blendedTiles.add(side)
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
  return { texture, tiles, transparentTiles, blendedTiles, columns, sky, fluidAnimations }
}

export function disposeTerrainAtlas(atlas: TerrainAtlas | null): void {
  if (!atlas) return
  atlas.texture.dispose()
  atlas.sky.sun?.dispose()
  atlas.sky.moon?.dispose()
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
  caveShading = false,
  blockLighting = false,
  leafWind?: Vector2
): void {
  const depth = material instanceof MeshDepthMaterial
  if (!depth && atlas) {
    // Discard clear pixels before the depth write, including in the faded terrain layer.
    material.alphaTest = 0.0001
  }
  const animationCount = fluidFrames.length
  const textureChunk = depth ? '#include <map_fragment>' : '#include <color_fragment>'
  material.customProgramCacheKey = () =>
    `terrain-${depth}-${Boolean(atlas)}-${animationCount}-${caveShading}-${blockLighting}-${Boolean(leafWind)}`
  material.onBeforeCompile = (shader) => {
    if (depth) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute float terrainFlags;\nvarying float vTerrainFlags;'
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvTerrainFlags = terrainFlags;'
        )
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vTerrainFlags;')
        .replace(
          '#include <alphatest_fragment>',
          'if (mod(vTerrainFlags, 2.0) < 0.5 || diffuseColor.a < 0.5) discard;'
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
    if (!depth && blockLighting) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute float blockLight;\nvarying float vBlockLight;'
        )
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBlockLight = blockLight;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vBlockLight;')
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.82, 0.61)
             * (vBlockLight * vBlockLight * 1.15);`
        )
    }
    if (!depth && leafWind) {
      shader.uniforms.leafWind = { value: leafWind }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float terrainFlags;\nuniform vec2 leafWind;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          if (terrainFlags >= 2.0) {
            float wave = leafWind.x * 1.6 + dot(position, vec3(0.64, 0.45, 0.52));
            transformed.xz += leafWind.y * vec2(sin(wave), 0.6 * sin(wave + 0.9));
          }`)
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
