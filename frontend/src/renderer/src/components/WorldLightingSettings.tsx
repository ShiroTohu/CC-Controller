import { useContext } from 'react'
import { ViewportAppearanceContext } from '../hooks/useViewportAppearance'
import { defaultSkyColors, isFixedTime, skyPhases } from '../lib/viewportAppearance'

const phaseLabels = { dawn: 'Dawn', day: 'Day', dusk: 'Dusk', night: 'Night' }

export function WorldLightingSettings(): React.JSX.Element | null {
  const viewport = useContext(ViewportAppearanceContext)
  if (!viewport) return null
  const { mode, timeSource, fixedTime, skyColors, animateFluids } = viewport.settings

  return (
    <div className="world-lighting-settings">
      <h3>Lighting time</h3>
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
      <h3>Sky colors</h3>
      <div className="world-sky-colors" role="group" aria-label="Sky colors by time of day">
        <span />
        <span>Horizon</span>
        <span>Overhead</span>
        {skyPhases.map((phase) => (
          <div className="world-sky-color-row" key={phase}>
            <span>{phaseLabels[phase]}</span>
            {(['horizon', 'zenith'] as const).map((position) => (
              <input
                key={position}
                type="color"
                aria-label={`${phaseLabels[phase]} ${position === 'horizon' ? 'horizon' : 'overhead'} color`}
                value={skyColors[phase][position]}
                onChange={(event) =>
                  viewport.update({
                    skyColors: {
                      ...skyColors,
                      [phase]: { ...skyColors[phase], [position]: event.currentTarget.value }
                    }
                  })
                }
              />
            ))}
          </div>
        ))}
      </div>
      <p>Colors blend throughout the day in Skybox mode.</p>
      <button type="button" onClick={() => viewport.update({ skyColors: defaultSkyColors })}>
        Reset sky colors
      </button>
      <h3>Water and lava</h3>
      <label className="world-fluid-animation">
        <input
          type="checkbox"
          checked={animateFluids}
          onChange={(event) => viewport.update({ animateFluids: event.currentTarget.checked })}
        />
        Animate water and lava
      </label>
      <p>Uses the active resource pack’s animations in textured modes.</p>
    </div>
  )
}
