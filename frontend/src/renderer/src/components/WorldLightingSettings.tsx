import { useContext } from 'react'
import { ViewportAppearanceContext } from '../hooks/useViewportAppearance'
import { isFixedTime } from '../lib/viewportAppearance'

export function WorldLightingSettings(): React.JSX.Element | null {
  const viewport = useContext(ViewportAppearanceContext)
  if (!viewport) return null
  const { timeSource, fixedTime } = viewport.settings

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
      )}
      <p>Personal to this world. Live lighting uses noon when the clock is unavailable.</p>
    </div>
  )
}
