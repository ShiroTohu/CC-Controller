import { useLayoutEffect, useMemo } from 'react'
import { BackSide, Color, Vector3 } from 'three'
import { daylightAt } from '../lib/viewportAppearance'
import type { ViewportMode } from '../lib/viewportAppearance'
import { VIEW_DISTANCE, WorldEnvironment } from './WorldGrid'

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
  varying vec3 skyDirection;

  void main() {
    vec3 direction = normalize(skyDirection);
    float elevation = pow(max(direction.y, 0.0), 0.6);
    vec3 sky = mix(horizon, zenith, elevation);
    float aboveHorizon = smoothstep(-0.02, 0.04, direction.y);
    float sun = smoothstep(0.9986, 0.9993, dot(direction, sunDirection)) * aboveHorizon;
    float moon = smoothstep(0.9992, 0.9997, dot(direction, -sunDirection)) * aboveHorizon;
    sky = mix(sky, vec3(1.0, 0.86, 0.55), sun);
    sky = mix(sky, vec3(0.82, 0.9, 1.0), moon);
    gl_FragColor = vec4(sky, 1.0);
    #include <colorspace_fragment>
  }
`

export function ViewportLighting({
  mode,
  hours,
  backgroundColor
}: {
  mode: ViewportMode
  hours: number
  backgroundColor?: string | null
}): React.JSX.Element {
  const dynamic = mode === 'lighting' || mode === 'skybox'
  const sky = mode === 'skybox'
  const preset = useMemo(() => {
    const { sun, daylight, twilight, ambient, directional } = daylightAt(hours)
    const sunDirection = new Vector3(...sun).normalize()
    const lightPosition = sunDirection.clone().multiplyScalar(sunDirection.y < 0 ? -100 : 100)
    const light = new Color('#a6c2ff')
      .lerp(new Color('#fff4df'), daylight)
      .lerp(new Color('#ffc095'), twilight * 0.55)
    const horizon = new Color('#53647f')
      .lerp(new Color('#c8e2f9'), daylight)
      .lerp(new Color('#e8a786'), twilight * 0.55)
    const zenith = new Color('#19253d').lerp(new Color('#5591d8'), daylight)
    return {
      ambient,
      directional,
      light,
      lightPosition,
      horizon,
      zenith,
      sunDirection
    }
  }, [hours])
  const skyUniforms = useMemo(
    () => ({
      horizon: { value: new Color() },
      zenith: { value: new Color() },
      sunDirection: { value: new Vector3() }
    }),
    []
  )
  useLayoutEffect(() => {
    skyUniforms.horizon.value.copy(preset.horizon)
    skyUniforms.zenith.value.copy(preset.zenith)
    skyUniforms.sunDirection.value.copy(preset.sunDirection)
  }, [preset, skyUniforms])

  return (
    <>
      <WorldEnvironment
        backgroundColor={sky ? `#${preset.horizon.getHexString()}` : backgroundColor}
      />
      <ambientLight intensity={dynamic ? preset.ambient : 0.7} />
      <directionalLight
        position={dynamic ? preset.lightPosition : [10, 100, 5]}
        color={dynamic ? preset.light : '#ffffff'}
        intensity={dynamic ? preset.directional : 1}
      />
      {sky && (
        <mesh name="Viewport skybox" frustumCulled={false} renderOrder={-10} raycast={() => {}}>
          <boxGeometry args={[2, 2, 2]} />
          <shaderMaterial
            side={BackSide}
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
            vertexShader={skyVertexShader}
            fragmentShader={skyFragmentShader}
            uniforms={skyUniforms}
          />
        </mesh>
      )}
    </>
  )
}
