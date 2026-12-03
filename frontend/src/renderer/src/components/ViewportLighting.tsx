import { useMemo } from 'react'
import { Color, Vector3 } from 'three'
import { daylightAt } from '../lib/viewportAppearance'
import type { ViewportMode } from '../lib/viewportAppearance'
import { ViewportSkybox } from './ViewportSkybox'
import { WorldEnvironment } from './WorldGrid'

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
    const horizon = new Color('#516583')
      .lerp(new Color('#beddfa'), daylight)
      .lerp(new Color('#e8a786'), twilight * 0.55)
    const zenith = new Color('#172743').lerp(new Color('#4b8ee0'), daylight)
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
