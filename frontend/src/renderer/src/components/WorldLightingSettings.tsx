import { useContext, useEffect } from 'react'
import { ViewportAppearanceContext } from '../hooks/useViewportAppearance'
import { defaultSkyColors, isFixedTime, skyPhases } from '../lib/viewportAppearance'
import type { LightingEffects } from '../lib/viewportAppearance'
import { SkyColorPicker } from './SkyColorPicker'

const phaseLabels = { dawn: 'Dawn', day: 'Day', dusk: 'Dusk', night: 'Night' }
const terrainEffects = [
  ['blockLight', 'Block light'],
  ['sunMoonLighting', 'Sun and moon lighting'],
  ['skyFill', 'Sky fill'],
  ['caveShading', 'Cave shading'],
  ['softShadows', 'Soft shadows'],
  ['atmosphericHaze', 'Atmospheric haze']
] as const satisfies ReadonlyArray<readonly [keyof LightingEffects, string]>
const skyEffects = [
  ['horizonGlow', 'Horizon glow'],
  ['celestialSprites', 'Sun and moon sprites'],
  ['stars', 'Stars']
] as const satisfies ReadonlyArray<readonly [keyof LightingEffects, string]>

export function WorldLightingSettings(): React.JSX.Element | null {
  const viewport = useContext(ViewportAppearanceContext)
  const setSkyPreview = viewport?.setSkyPreview
  useEffect(() => () => setSkyPreview?.(null), [setSkyPreview])
  if (!viewport) return null
  const { mode, timeSource, fixedTime, skyColors, animateFluids, underwaterTint, lightingEffects } =
    viewport.settings
  const effectToggle = ([key, label]: readonly [keyof LightingEffects, string]) => (
    <label className="world-lighting-checkbox" key={key}>
      <input
        type="checkbox"
        checked={lightingEffects[key]}
        onChange={(event) =>
          viewport.update({
            lightingEffects: { ...lightingEffects, [key]: event.currentTarget.checked }
          })
        }
      />
      {label}
    </label>
  )

  return (
    <div className="world-lighting-settings">
      <h3>Lighting &amp; sky</h3>
      <label>
        Time source
        <select
          value={timeSource}
          onChange={(event) =>
            viewport.update({
              timeSource: event.currentTarget.value === 'fixed' ? 'fixed' : 'live'
            })
          }
        >
          <option value="live">Live in-game time</option>
          <option value="fixed">Fixed time</option>
        </select>
      </label>
      {timeSource === 'fixed' && (
        <>
          <label>
            Fixed lighting time
            <input
              type="time"
              value={fixedTime}
              onChange={(event) => {
                const time = event.currentTarget.value
                if (isFixedTime(time)) viewport.update({ fixedTime: time })
              }}
            />
          </label>
          {mode === 'skybox' && viewport.lookAtSky && (
            <button type="button" onClick={viewport.lookAtSky}>
              Look at sun or moon
            </button>
          )}
        </>
      )}
      <p>Personal to this world. Live lighting uses noon when the clock is unavailable.</p>
      <h3>Terrain lighting</h3>
      <p>
        Block light works in all viewport modes. The other controls apply in Time-of-day lighting
        and Skybox.
      </p>
      {terrainEffects.map(effectToggle)}
      <h3>Skybox effects</h3>
      {skyEffects.map(effectToggle)}
      <h3>Sky colors</h3>
      <div className="world-sky-colors" role="group" aria-label="Sky colors by time of day">
        <span />
        <span>Horizon</span>
        <span>Overhead</span>
        {skyPhases.map((phase) => (
          <div className="world-sky-color-row" key={phase}>
            <span>{phaseLabels[phase]}</span>
            {(['horizon', 'zenith'] as const).map((position) => (
              <SkyColorPicker
                key={position}
                label={`${phaseLabels[phase]} ${position === 'horizon' ? 'horizon' : 'overhead'} color`}
                color={skyColors[phase][position]}
                open={
                  viewport.skyPreview?.phase === phase && viewport.skyPreview.position === position
                }
                onOpenChange={(open) =>
                  viewport.setSkyPreview((current) => {
                    if (open) return { phase, position }
                    return current?.phase === phase && current.position === position
                      ? null
                      : current
                  })
                }
                onColorChange={(color) =>
                  viewport.update({
                    skyColors: {
                      ...skyColors,
                      [phase]: { ...skyColors[phase], [position]: color }
                    }
                  })
                }
              />
            ))}
          </div>
        ))}
      </div>
      <p>Opening a picker previews that time of day. Your lighting time stays the same.</p>
      <button type="button" onClick={() => viewport.update({ skyColors: defaultSkyColors })}>
        Reset sky colors
      </button>
      <h3>Water and lava</h3>
      <label className="world-fluid-animation world-lighting-checkbox">
        <input
          type="checkbox"
          checked={animateFluids}
          onChange={(event) => viewport.update({ animateFluids: event.currentTarget.checked })}
        />
        Animate water and lava
      </label>
      <p>Uses the active resource pack’s animations in textured modes.</p>
      <label className="world-lighting-checkbox">
        <input
          type="checkbox"
          checked={underwaterTint}
          onChange={(event) => viewport.update({ underwaterTint: event.currentTarget.checked })}
        />
        Underwater tint
      </label>
    </div>
  )
}
