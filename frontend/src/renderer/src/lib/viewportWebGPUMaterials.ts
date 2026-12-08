import { BackSide, Color, DoubleSide, Vector3 } from 'three'
import type { Texture, Vector2, Vector4 } from 'three'
import { MeshStandardNodeMaterial, NodeMaterial, PhysicalLightingModel } from 'three/webgpu'
import type { LightingModelReflectedLight, Node, NodeBuilder, UniformNode } from 'three/webgpu'
import {
  Fn,
  If,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  diffuseColor,
  float,
  modelPosition,
  mix,
  normalLocal,
  PI,
  positionGeometry,
  positionWorld,
  screenCoordinate,
  screenDPR,
  screenSize,
  select,
  smoothstep,
  texture,
  uint,
  uniform,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl'
import { TILE_SIZE, TILE_STRIDE } from './terrainAtlas'
import type { TerrainAtlas } from './terrainAtlas'

class TerrainLighting extends PhysicalLightingModel {
  override start(builder: NodeBuilder): void {
    super.start(builder)
    const light = builder.getContext().reflectedLight as LightingModelReflectedLight
    const sky = varying(attribute('skylight', 'float'))
    const exposure = smoothstep(0.34, 1, sky)
    const caveFill = varying(normalLocal.y.mul(0.06).add(0.24))
    light.directDiffuse.mulAssign(exposure)
    light.directSpecular.mulAssign(exposure)
    light.indirectDiffuse.assign(
      mix(diffuseColor.rgb.mul(caveFill.div(PI)), light.indirectDiffuse, sky)
    )
    light.indirectSpecular.mulAssign(sky)
  }
}

class ShadedTerrainMaterial extends MeshStandardNodeMaterial {
  override setupLightingModel(): PhysicalLightingModel {
    return new TerrainLighting()
  }
}

export function terrainMaterial({
  atlas,
  fluidFrames,
  leafWind,
  faded,
  blended,
  caveShading,
  blockLighting,
  shadows
}: {
  atlas: TerrainAtlas | null
  fluidFrames: Vector4[]
  leafWind?: Vector2
  faded: boolean
  blended: boolean
  caveShading: boolean
  blockLighting: boolean
  shadows: boolean
}): MeshStandardNodeMaterial {
  const material = caveShading ? new ShadedTerrainMaterial() : new MeshStandardNodeMaterial()
  material.transparent = faded || blended
  material.opacity = faded ? 0.1 : 1
  material.depthWrite = !material.transparent
  const flags = attribute('terrainFlags', 'float')
  if (leafWind) {
    const wind = uniform(leafWind)
    const wave = wind.x.mul(1.6).add(positionGeometry.dot(vec3(0.64, 0.45, 0.52)))
    const sway = vec3(wave.sin(), 0, wave.add(0.9).sin().mul(0.6)).mul(wind.y)
    material.positionNode = positionGeometry.add(select(flags.greaterThanEqual(2), sway, vec3(0)))
  }

  const color = varying(attribute('color', 'vec4'))
  const tile = varying(attribute('blockTile', 'float')).add(0.5).floor()
  let shadowAlpha = color.a
  if (atlas) {
    const uv = varying(attribute('blockUV', 'vec2')).fract().mul(TILE_SIZE).add(1)
    const sample = (id: Node): Node => {
      const cell = vec2(id.mod(atlas.columns), id.div(atlas.columns).floor())
      return texture(
        atlas.texture,
        cell
          .mul(TILE_STRIDE)
          .add(uv)
          .div(atlas.columns * TILE_STRIDE)
      ).level(float(0))
    }
    material.colorNode = Fn(() => {
      const result = color.toVar()
      If(tile.greaterThan(0), () => {
        const animation = vec4(tile, tile, tile, 0).toVar()
        for (const frame of fluidFrames) {
          const entry = uniform(frame)
          If(entry.x.equal(tile), () => animation.assign(entry))
        }
        const texel = sample(animation.y).toVar()
        if (fluidFrames.length) {
          If(animation.w.greaterThan(0), () =>
            texel.assign(mix(texel, sample(animation.z), animation.w))
          )
        }
        result.assign(vec4(texel.rgb, color.a.mul(texel.a)))
      })
      return result
    })()
    material.alphaTest = 0.0001
    if (shadows) shadowAlpha = color.a.mul(select(tile.greaterThan(0), sample(tile).a, 1))
  } else {
    material.colorNode = color
  }
  if (blockLighting) {
    const light = varying(attribute('blockLight', 'float'))
    material.emissiveNode = diffuseColor.rgb
      .mul(vec3(1, 0.82, 0.61))
      .mul(light.mul(light).mul(1.15))
  }
  if (shadows) {
    material.shadowSide = BackSide
    material.castShadowNode = Fn(() => {
      varying(flags).mod(2)
        .lessThan(0.5)
        .or(shadowAlpha.lessThan(0.5))
        .discard()
      return vec4(0, 0, 0, 1)
    })()
  }
  return material
}

export function gridMaterial(
  cellSize: number,
  sectionSize: number,
  distance: number,
  cellColor: Color,
  sectionColor: Color,
  xAxisColor: Color,
  zAxisColor: Color
): NodeMaterial {
  const material = new NodeMaterial()
  material.setValues({
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    fog: false
  })
  const centered = cameraPosition.xz.sub(modelPosition.xz)
  const position = positionGeometry.xzy.mul(distance).add(vec3(centered.x, 0, centered.y))
  material.positionNode = position
  const grid = varying(position.xz)
  const offset = varying(position.xz.sub(centered))

  const line = (size: number, thickness: number): Node => {
    const coordinates = grid.div(size)
    const pixel = coordinates.fwidth().max(vec2(0.000001))
    const edge = coordinates.sub(0.5).fract().sub(0.5).abs().div(pixel)
    return edge.x
      .min(edge.y)
      .add(1 - thickness)
      .clamp()
      .oneMinus()
  }
  const cell = line(cellSize, 0.75)
  const section = line(sectionSize, 1)
  const axes = grid
    .abs()
    .div(grid.fwidth().max(vec2(0.000001)))
    .clamp()
    .oneMinus()
  const gridColor = mix(uniform(cellColor), uniform(sectionColor), section)
  const xColor = mix(gridColor, uniform(xAxisColor), axes.y)
  const color = mix(xColor, uniform(zAxisColor), axes.x)
  const fade = offset.length().div(distance).min(1).oneMinus().pow(1.5)
  const opacity = cell.mul(0.75).max(section).max(axes.x.max(axes.y)).mul(fade)
  material.fragmentNode = Fn(() => {
    opacity.lessThanEqual(0).discard()
    return vec4(color, opacity)
  })()
  return material
}

export function cloudMaterial(color: Color, distanceLimit: number): {
  material: NodeMaterial
  color: Color
  opacity: UniformNode<number>
} {
  const opacity = uniform(0)
  const material = new NodeMaterial()
  material.setValues({ transparent: true, depthWrite: false, toneMapped: false, fog: false })
  const distance = positionWorld.sub(cameraPosition).length()
  const fade = smoothstep(distanceLimit * 0.5, distanceLimit, distance).oneMinus()
  const shade = varying(attribute('cloudShade', 'float'))
  material.fragmentNode = Fn(() => {
    fade.lessThanEqual(0).discard()
    return vec4(uniform(color).mul(shade), opacity.mul(fade))
  })()
  return { material, color, opacity }
}

export function hatchMaterial(
  color: Color,
  doubleSided: boolean | undefined
): { material: NodeMaterial; phase: UniformNode<number> } {
  const phase = uniform(0)
  const material = new NodeMaterial()
  material.setValues({
    ...(doubleSided && { side: DoubleSide }),
    forceSinglePass: true,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false
  })
  // The WebGL shader measures fragment Y from the bottom of the drawing buffer.
  const coordinate = screenCoordinate.x.add(screenSize.y.sub(screenCoordinate.y))
  const stripe = coordinate.div(screenDPR.mul(10)).sub(phase).fract().sub(0.5).abs()
  material.fragmentNode = vec4(
    uniform(color),
    smoothstep(0.04, 0.14, stripe).oneMinus().mul(0.17).add(0.12)
  )
  return { material, phase }
}

function skyClip(direction: Node): Node {
  const view = cameraViewMatrix.mul(vec4(direction, 0)).xyz
  const inverseAspect = cameraProjectionMatrix
    .element(uint(0))
    .x.div(cameraProjectionMatrix.element(uint(1)).y)
  const orthographic = vec4(
    view.x.mul(1.303225).mul(inverseAspect),
    view.y.mul(1.303225),
    0,
    view.z.negate()
  )
  return select(
    cameraProjectionMatrix.element(uint(3)).w.equal(1),
    orthographic,
    cameraProjectionMatrix.mul(vec4(view, 0))
  ).xyww
}

export function skyMaterial(
  sunTexture: Texture,
  moonTexture: Texture
): {
  material: NodeMaterial
  horizon: UniformNode<Color>
  zenith: UniformNode<Color>
  sunDirection: UniformNode<Vector3>
  glow: UniformNode<number>
  sprites: UniformNode<boolean>
} {
  const horizon = uniform(new Color())
  const zenith = uniform(new Color())
  const sunDirection = uniform(new Vector3())
  const glowColor = uniform(new Color('#ffc295'))
  const glow = uniform(0)
  const sprites = uniform(false)
  const direction = varying(positionGeometry).normalize()
  const material = new NodeMaterial()
  material.setValues({
    side: BackSide,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false
  })
  material.vertexNode = skyClip(positionGeometry)

  const sprite = (art: Texture, center: Node, size: number): Node => {
    const facing = direction.dot(center)
    const right = center.cross(vec3(0, 1, 0)).normalize()
    const up = right.cross(center)
    const uv = vec2(direction.dot(right), direction.dot(up))
      .div(facing.max(0.000001).mul(2 * size))
      .add(0.5)
    const pixel = texture(art, uv).level(float(0))
    const brightness = pixel.r.max(pixel.g.max(pixel.b))
    const within = uv.x
      .greaterThanEqual(0)
      .and(uv.x.lessThanEqual(1))
      .and(uv.y.greaterThanEqual(0))
      .and(uv.y.lessThanEqual(1))
      .and(facing.greaterThan(0))
    return vec4(pixel.rgb, select(within, pixel.a.mul(smoothstep(0, 0.22, brightness)), 0))
  }

  material.fragmentNode = Fn(() => {
    const sky = mix(horizon, zenith, direction.y.max(0).pow(0.6)).toVar()
    const towardSun = direction.dot(sunDirection).max(0).pow(7)
    const band = direction.y.abs().mul(-6).exp()
    sky.assign(mix(sky, glowColor, glow.mul(towardSun).mul(band).mul(0.75)))
    If(sprites, () => {
      const aboveHorizon = smoothstep(0, 0.04, direction.y)
      const sun = sprite(sunTexture, sunDirection, 0.16)
      const moon = sprite(moonTexture, sunDirection.negate(), 0.11)
      sky.assign(mix(sky, sun.rgb, sun.a.mul(aboveHorizon)))
      sky.assign(mix(sky, moon.rgb, moon.a.mul(aboveHorizon)))
    })
    return vec4(sky, 1)
  })()
  return { material, horizon, zenith, sunDirection, glow, sprites }
}

export function starsMaterial(): {
  material: NodeMaterial
  moonDirection: UniformNode<Vector3>
  starlight: UniformNode<number>
  sprites: UniformNode<boolean>
} {
  const moonDirection = uniform(new Vector3())
  const starlight = uniform(0)
  const sprites = uniform(false)
  const direction = attribute('starDirection', 'vec3')
  const brightness = attribute('brightness', 'float')
  const clip = skyClip(direction)
  const size = brightness.mul(brightness).mul(2).add(1).mul(screenDPR)
  const offset = positionGeometry.xy.mul(size).mul(2).div(screenSize).mul(clip.w)
  const moonFade = smoothstep(0.985, 0.99, direction.dot(moonDirection)).oneMinus()
  const alpha = brightness
    .mul(0.69)
    .add(0.26)
    .mul(starlight)
    .mul(smoothstep(0, 0.16, direction.y))
    .mul(select(sprites, moonFade, 1))
  const material = new NodeMaterial()
  material.setValues({
    side: DoubleSide,
    forceSinglePass: true,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    fog: false
  })
  material.vertexNode = vec4(clip.xy.add(offset), clip.zw)
  material.fragmentNode = vec4(vec3(0.88, 0.92, 1), varying(alpha))
  return { material, moonDirection, starlight, sprites }
}
