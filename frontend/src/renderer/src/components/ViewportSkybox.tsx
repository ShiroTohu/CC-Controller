import { useEffect, useLayoutEffect, useMemo } from 'react'
import { BackSide, Color, Vector3 } from 'three'
import { useResourcePackAtlas } from '../hooks/useResourcePacks'
import { defaultSkyTextures } from '../lib/skyTextures'
import { VIEW_DISTANCE } from './WorldGrid'

const skyVertexShader = /* glsl */ `
  varying vec3 skyDirection;
  void main() {
    skyDirection = position;
    vec4 clip = projectionMatrix * viewMatrix *
      vec4(cameraPosition + position * ${VIEW_DISTANCE}.0, 1.0);
    gl_Position = clip.xyww;
  }
`

const skyFragmentShader = /* glsl */ `
  uniform vec3 horizon;
  uniform vec3 zenith;
  uniform vec3 sunDirection;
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
    float aboveHorizon = smoothstep(0.0, 0.04, direction.y);
    vec4 sun = celestialPixel(sunTexture, direction, sunDirection, 0.16);
    vec4 moon = celestialPixel(moonTexture, direction, -sunDirection, 0.11);
    sky = mix(sky, sun.rgb, sun.a * aboveHorizon);
    sky = mix(sky, moon.rgb, moon.a * aboveHorizon);
    gl_FragColor = vec4(sky, 1.0);
    #include <colorspace_fragment>
  }
`

export function ViewportSkybox({
  horizon,
  zenith,
  sunDirection
}: {
  horizon: Color
  zenith: Color
  sunDirection: Vector3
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
  const uniforms = useMemo(
    () => ({
      horizon: { value: new Color() },
      zenith: { value: new Color() },
      sunDirection: { value: new Vector3() },
      sunTexture: { value: defaults.sun },
      moonTexture: { value: defaults.moon }
    }),
    [defaults]
  )
  useLayoutEffect(() => {
    uniforms.horizon.value.copy(horizon)
    uniforms.zenith.value.copy(zenith)
    uniforms.sunDirection.value.copy(sunDirection)
    uniforms.sunTexture.value = sun
    uniforms.moonTexture.value = moon
  }, [uniforms, horizon, zenith, sunDirection, sun, moon])

  return (
    <mesh name="Viewport skybox" frustumCulled={false} renderOrder={-10} raycast={() => {}}>
      <boxGeometry args={[2, 2, 2]} />
      <shaderMaterial
        side={BackSide}
        depthTest={false}
        depthWrite={false}
        toneMapped={false}
        vertexShader={skyVertexShader}
        fragmentShader={skyFragmentShader}
        uniforms={uniforms}
      />
    </mesh>
  )
}
