import { useMemo } from 'react'
import { Color, Vector3 } from 'three'
import { daylightAt, skyColorBlend } from '../lib/viewportAppearance'
import type { SkyColors, ViewportMode } from '../lib/viewportAppearance'
import { ViewportSkybox } from './ViewportSkybox'
import { WorldEnvironment } from './WorldGrid'

export function ViewportLighting({
  mode,
  hours,
  skyColors,
  backgroundColor
}: {
  mode: ViewportMode
  hours: number
  skyColors: SkyColors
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
    const { from, to, weight } = skyColorBlend(hours)
    const horizon = new Color(skyColors[from].horizon).lerp(
      new Color(skyColors[to].horizon),
      weight
    )
    const zenith = new Color(skyColors[from].zenith).lerp(new Color(skyColors[to].zenith), weight)
    return {
      ambient,
      directional,
      light,
      lightPosition,
      horizon,
      zenith,
      sunDirection
    }
  }, [hours, skyColors])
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
        <ViewportSkybox
          horizon={preset.horizon}
          zenith={preset.zenith}
          sunDirection={preset.sunDirection}
        />
      )}
    </>
  )
}
