/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { Color, Vector3 } from 'three'
import type { DirectionalLight } from 'three'
import type { OrbitControls } from 'three-stdlib'
import {
  daylightAt,
  hasTimeOfDayLighting,
  skyColorBlend,
  usesViewportShadows
} from '../lib/viewportAppearance'
import type { LightingEffects, SkyColors, ViewportMode } from '../lib/viewportAppearance'
import { ViewportSkybox } from './ViewportSkybox'
import { ViewportClouds } from './ViewportClouds'
import { WorldEnvironment } from './WorldGrid'

const shadowRadius = 56
const lightDistance = 128

export function ViewportLighting({
  mode,
  hours,
  skyColors,
  effects,
  backgroundColor,
  showClouds,
  light
}: {
  mode: ViewportMode
  hours: number
  skyColors: SkyColors
  effects: LightingEffects
  backgroundColor?: string | null
  showClouds?: boolean
  light: RefObject<DirectionalLight | null>
}): React.JSX.Element {
  const dynamic = hasTimeOfDayLighting(mode)
  const sky = mode === 'skybox'
  const shadows = usesViewportShadows(mode, effects)
  const shadowTarget = useRef(new Vector3())
  const shadowPosition = useRef(new Vector3())
  const preset = useMemo(() => {
    const { sun, daylight, twilight, sunlight, moonlight, starlight } = daylightAt(hours)
    const sunDirection = new Vector3(...sun).normalize()
    const sunUp = sunDirection.y >= 0
    const { from, to, weight } = skyColorBlend(hours)
    const horizon = new Color(skyColors[from].horizon).lerp(
      new Color(skyColors[to].horizon),
      weight
    )
    const zenith = new Color(skyColors[from].zenith).lerp(new Color(skyColors[to].zenith), weight)
    const fillSky = new Color('#a1bdff').lerp(new Color('#e8f2ff'), daylight).lerp(zenith, 0.35)
    const fillGround = new Color('#4c5875').lerp(new Color('#ad987d'), daylight)
    return {
      directColor: sunUp
        ? new Color('#fff5e5').lerp(new Color('#ff9c61'), twilight)
        : new Color('#95b5ff'),
      directIntensity: sunUp ? sunlight : moonlight,
      lightOffset: sunDirection.clone().multiplyScalar(sunUp ? lightDistance : -lightDistance),
      fillSky,
      fillGround,
      fillIntensity: 0.52 + daylight * 0.25,
      horizon,
      zenith,
      sunDirection,
      twilight,
      starlight,
      daylight
    }
  }, [hours, skyColors])

  useEffect(() => {
    const shadow = light.current?.shadow
    if (!shadows || !shadow) return
    shadow.autoUpdate = false
    shadow.needsUpdate = true
    return () => {
      shadow.dispose()
      shadow.map = null
      shadow.mapPass = null
    }
  }, [light, shadows])

  useFrame(({ controls, camera }) => {
    const source = light.current
    if (!source) return
    if (shadows) {
      const target = (controls as OrbitControls | null)?.target
      if (target) source.target.position.copy(target)
      else camera.getWorldDirection(source.target.position).multiplyScalar(32).add(camera.position)
      source.position.copy(source.target.position).add(preset.lightOffset)
      source.target.updateMatrixWorld()
      if (
        !shadowTarget.current.equals(source.target.position) ||
        !shadowPosition.current.equals(source.position)
      ) {
        source.shadow.needsUpdate = true
        shadowTarget.current.copy(source.target.position)
        shadowPosition.current.copy(source.position)
      }
    } else if (source.target.position.lengthSq()) {
      source.target.position.set(0, 0, 0)
      source.target.updateMatrixWorld()
      if (dynamic) source.position.copy(preset.lightOffset)
    }
  })

  return (
    <>
      <WorldEnvironment
        backgroundColor={sky ? `#${preset.horizon.getHexString()}` : backgroundColor}
        fog={dynamic ? (effects.atmosphericHaze ? 'haze' : 'none') : 'distance'}
      />
      <ambientLight intensity={dynamic ? 0.43 : 0.7} />
      {dynamic && effects.skyFill && (
        <hemisphereLight
          color={preset.fillSky}
          groundColor={preset.fillGround}
          intensity={preset.fillIntensity}
        />
      )}
      <directionalLight
        ref={light}
        position={dynamic ? preset.lightOffset : [10, 100, 5]}
        color={dynamic ? preset.directColor : '#ffffff'}
        intensity={dynamic ? (effects.sunMoonLighting ? preset.directIntensity : 0) : 1}
        castShadow={shadows}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-shadowRadius}
        shadow-camera-right={shadowRadius}
        shadow-camera-top={shadowRadius}
        shadow-camera-bottom={-shadowRadius}
        shadow-camera-near={24}
        shadow-camera-far={240}
        shadow-normalBias={0.07}
        shadow-bias={-0.00012}
        shadow-radius={2}
      />
      {sky && (
        <ViewportSkybox
          horizon={preset.horizon}
          zenith={preset.zenith}
          sunDirection={preset.sunDirection}
          glow={effects.horizonGlow ? preset.twilight : 0}
          starlight={effects.stars ? preset.starlight : 0}
          celestialSprites={effects.celestialSprites}
        />
      )}
      {showClouds && <ViewportClouds daylight={dynamic ? preset.daylight : 1} />}
    </>
  )
}
