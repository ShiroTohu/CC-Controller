/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useEffect, useLayoutEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Vector3
} from 'three'
import { useResourcePackAtlas } from '../hooks/useResourcePacks'
import { defaultSkyTextures } from '../lib/skyTextures'
import { selectWebGPUMaterials } from '../lib/viewportRenderer'

const skyProjection = /* glsl */ `
  vec4 projectSky(vec3 direction) {
    vec3 viewDirection = mat3(viewMatrix) * direction;
    vec4 clip = projectionMatrix * vec4(viewDirection, 0.0);
    if (projectionMatrix[3][3] == 1.0) {
      // Keep an angular sky view when the terrain is in orthographic mode.
      float fieldOfViewScale = 1.303225; // cot(75 degrees / 2)
      float inverseAspect = projectionMatrix[0][0] / projectionMatrix[1][1];
      clip = vec4(viewDirection.x * fieldOfViewScale * inverseAspect,
                  viewDirection.y * fieldOfViewScale, 0.0, -viewDirection.z);
    }
    return clip.xyww;
  }
`

const skyVertexShader = /* glsl */ `
  ${skyProjection}
  varying vec3 skyDirection;
  void main() {
    skyDirection = position;
    gl_Position = projectSky(position);
  }
`

const skyFragmentShader = /* glsl */ `
  uniform vec3 horizon;
  uniform vec3 zenith;
  uniform vec3 sunDirection;
  uniform vec3 glowColor;
  uniform float glow;
  uniform bool celestialSprites;
  uniform sampler2D sunTexture;
  uniform sampler2D moonTexture;
  varying vec3 skyDirection;

  vec4 celestialPixel(sampler2D art, vec3 direction, vec3 center, float halfSize) {
    float facing = dot(direction, center);
    if (facing <= 0.0) return vec4(0.0);
    vec3 right = normalize(cross(center, vec3(0.0, 1.0, 0.0)));
    vec3 up = cross(right, center);
    vec2 uv = vec2(dot(direction, right), dot(direction, up)) / (2.0 * facing * halfSize) + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec4(0.0);
    vec4 pixel = texture2D(art, uv);
    // Minecraft packs may use opaque black where another texture uses alpha.
    float brightness = max(pixel.r, max(pixel.g, pixel.b));
    return vec4(pixel.rgb, pixel.a * smoothstep(0.0, 0.22, brightness));
  }

  void main() {
    vec3 direction = normalize(skyDirection);
    float elevation = pow(max(direction.y, 0.0), 0.6);
    vec3 sky = mix(horizon, zenith, elevation);
    float towardSun = pow(max(dot(direction, sunDirection), 0.0), 7.0);
    float horizonBand = exp(-6.0 * abs(direction.y));
    sky = mix(sky, glowColor, glow * towardSun * horizonBand * 0.75);
    if (celestialSprites) {
      float aboveHorizon = smoothstep(0.0, 0.04, direction.y);
      vec4 sun = celestialPixel(sunTexture, direction, sunDirection, 0.16);
      vec4 moon = celestialPixel(moonTexture, direction, -sunDirection, 0.11);
      sky = mix(sky, sun.rgb, sun.a * aboveHorizon);
      sky = mix(sky, moon.rgb, moon.a * aboveHorizon);
    }
    gl_FragColor = vec4(sky, 1.0);
    #include <colorspace_fragment>
  }
`

const starsVertexShader = /* glsl */ `
  ${skyProjection}
  attribute float brightness;
  uniform vec3 moonDirection;
  uniform float starlight;
  uniform float pixelRatio;
  uniform bool celestialSprites;
  varying float starAlpha;

  void main() {
    gl_Position = projectSky(position);
    gl_PointSize = mix(1.0, 3.0, brightness * brightness) * pixelRatio;
    starAlpha = mix(0.26, 0.95, brightness) * starlight * smoothstep(0.0, 0.16, position.y);
    if (celestialSprites) {
      // Leave space for the moon's square sprite and its transparent border.
      starAlpha *= 1.0 - smoothstep(0.985, 0.99, dot(position, moonDirection));
    }
  }
`

const starsFragmentShader = /* glsl */ `
  varying float starAlpha;
  void main() {
    gl_FragColor = vec4(0.88, 0.92, 1.0, starAlpha);
    #include <colorspace_fragment>
  }
`

function SquareStars({
  sunDirection,
  starlight,
  celestialSprites
}: {
  sunDirection: Vector3
  starlight: number
  celestialSprites: boolean
}): React.JSX.Element {
  const pixelRatio = useThree((state) => state.viewport.dpr)
  const webGPU = useThree(selectWebGPUMaterials)
  const stars = useMemo(() => webGPU?.starsMaterial(), [webGPU])
  useLayoutEffect(() => {
    if (!stars) return
    stars.moonDirection.value.copy(sunDirection).negate()
    stars.starlight.value = starlight
    stars.sprites.value = celestialSprites
  }, [stars, sunDirection, starlight, celestialSprites])
  useEffect(() => () => stars?.material.dispose(), [stars])
  const geometry = useMemo(() => {
    const count = 850
    const positions = new Float32Array(count * 3)
    const brightness = new Float32Array(count)
    // Fixed seed: the sky stays put while panning, toggling effects, and reloading.
    let seed = 104729
    const random = (): number => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      return seed / 4294967296
    }
    for (let i = 0; i < count; i++) {
      const height = random()
      const azimuth = random() * Math.PI * 2
      const radius = Math.sqrt(1 - height * height)
      positions.set([radius * Math.cos(azimuth), height, radius * Math.sin(azimuth)], i * 3)
      brightness[i] = random()
    }
    if (webGPU) {
      const quads = new InstancedBufferGeometry()
      quads.instanceCount = count
      return quads
        .setAttribute(
          'position',
          new BufferAttribute(
            new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
            3
          )
        )
        .setIndex([0, 1, 2, 0, 2, 3])
        .setAttribute('starDirection', new InstancedBufferAttribute(positions, 3))
        .setAttribute('brightness', new InstancedBufferAttribute(brightness, 1))
    }
    return new BufferGeometry()
      .setAttribute('position', new BufferAttribute(positions, 3))
      .setAttribute('brightness', new BufferAttribute(brightness, 1))
  }, [webGPU])
  useEffect(() => () => geometry.dispose(), [geometry])
  const uniforms = useMemo(
    () => ({
      moonDirection: { value: sunDirection.clone().negate() },
      starlight: { value: starlight },
      pixelRatio: { value: pixelRatio },
      celestialSprites: { value: celestialSprites }
    }),
    [sunDirection, starlight, pixelRatio, celestialSprites]
  )
  if (stars) {
    return (
      <mesh
        name="Viewport stars"
        geometry={geometry}
        material={stars.material}
        frustumCulled={false}
        renderOrder={-9}
        raycast={() => {}}
        dispose={null}
      />
    )
  }
  return (
    <points
      name="Viewport stars"
      geometry={geometry}
      frustumCulled={false}
      renderOrder={-9}
      raycast={() => {}}
    >
      <shaderMaterial
        transparent
        depthWrite={false}
        toneMapped={false}
        vertexShader={starsVertexShader}
        fragmentShader={starsFragmentShader}
        uniforms={uniforms}
      />
    </points>
  )
}

export function ViewportSkybox({
  horizon,
  zenith,
  sunDirection,
  glow,
  starlight,
  celestialSprites
}: {
  horizon: Color
  zenith: Color
  sunDirection: Vector3
  glow: number
  starlight: number
  celestialSprites: boolean
}): React.JSX.Element {
  const atlas = useResourcePackAtlas()
  const defaults = useMemo(defaultSkyTextures, [])
  useEffect(
    () => () => {
      defaults.sun.dispose()
      defaults.moon.dispose()
    },
    [defaults]
  )
  const sun = atlas?.sky.sun ?? defaults.sun
  const moon = atlas?.sky.moon ?? defaults.moon
  const webGPU = useThree(selectWebGPUMaterials)
  const sky = useMemo(() => webGPU?.skyMaterial(sun, moon), [webGPU, sun, moon])
  useEffect(() => () => sky?.material.dispose(), [sky])
  const uniforms = useMemo(
    () => ({
      horizon: { value: new Color() },
      zenith: { value: new Color() },
      sunDirection: { value: new Vector3() },
      glowColor: { value: new Color('#ffc295') },
      glow: { value: 0 },
      celestialSprites: { value: true },
      sunTexture: { value: defaults.sun },
      moonTexture: { value: defaults.moon }
    }),
    [defaults]
  )
  useLayoutEffect(() => {
    uniforms.horizon.value.copy(horizon)
    uniforms.zenith.value.copy(zenith)
    uniforms.sunDirection.value.copy(sunDirection)
    uniforms.glow.value = glow
    uniforms.celestialSprites.value = celestialSprites
    uniforms.sunTexture.value = sun
    uniforms.moonTexture.value = moon
    if (sky) {
      sky.horizon.value.copy(horizon)
      sky.zenith.value.copy(zenith)
      sky.sunDirection.value.copy(sunDirection)
      sky.glow.value = glow
      sky.sprites.value = celestialSprites
    }
  }, [uniforms, sky, horizon, zenith, sunDirection, glow, celestialSprites, sun, moon])

  return (
    <>
      <mesh name="Viewport skybox" frustumCulled={false} renderOrder={-10} raycast={() => {}}>
        <boxGeometry args={[2, 2, 2]} />
        {sky ? (
          <primitive attach="material" object={sky.material} />
        ) : (
          <shaderMaterial
            side={BackSide}
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
            vertexShader={skyVertexShader}
            fragmentShader={skyFragmentShader}
            uniforms={uniforms}
          />
        )}
      </mesh>
      {starlight > 0 && (
        <SquareStars
          sunDirection={sunDirection}
          starlight={starlight}
          celestialSprites={celestialSprites}
        />
      )}
    </>
  )
}
