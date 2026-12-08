import { useEffect, useState } from 'react'
import { useAuthRequest } from '../hooks/useAuthRequest'
import { api } from '../lib/api'

type Limits = {
  exploration_run_minutes: number
  exploration_cube_cells: number
}

const limitsPath = '/exploration/settings'
const maxSettingValue = 2_147_483_647

export function ExplorationAdminSettings(): React.JSX.Element {
  const [limits, setLimits] = useState<Limits>()
  const [loadError, setLoadError] = useState('')
  const request = useAuthRequest()
  useEffect(() => {
    const controller = new AbortController()
    void api<Limits>(limitsPath, 'GET', undefined, undefined, controller.signal).then(
      (settings) => {
        if (!controller.signal.aborted) setLimits(settings)
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setLoadError(error instanceof Error ? error.message : 'Could not load exploration limits.')
      }
    )
    return () => controller.abort()
  }, [])
  return (
    <section className="settings-content radix-settings" aria-labelledby="exploration-limits-title">
      <h3 id="exploration-limits-title">Exploration limits</h3>
      <p>Use 0 for unlimited. These settings apply controller-wide.</p>
      {loadError && <p className="settings-feedback" role="alert">{loadError}</p>}
      {!limits && !loadError && <p role="status">Loading exploration limits…</p>}
      {limits && (
        <form
          aria-labelledby="exploration-limits-title"
          onSubmit={(event) => {
            event.preventDefault()
            const fields = new FormData(event.currentTarget)
            const values: Limits = {
              exploration_run_minutes: Number(fields.get('exploration_run_minutes')),
              exploration_cube_cells: Number(fields.get('exploration_cube_cells'))
            }
            void request.run(async () => {
              await api(limitsPath, 'PUT', values)
            }, 'Exploration limits saved.')
          }}
        >
          <fieldset disabled={request.pending}>
            <div>
              <label className="settings-field">
                Maximum exploration time (minutes)
                <input
                  name="exploration_run_minutes"
                  type="number"
                  min={0}
                  max={maxSettingValue}
                  step={1}
                  defaultValue={limits.exploration_run_minutes}
                  aria-describedby="exploration-time-description"
                  required
                />
              </label>
              <small id="exploration-time-description">
                Per run. The turtle starts returning home when time expires.
              </small>
            </div>
            <div>
              <label className="settings-field">
                Maximum blocks per Pathfinding cube
                <input
                  name="exploration_cube_cells"
                  type="number"
                  min={0}
                  max={maxSettingValue}
                  step={1}
                  defaultValue={limits.exploration_cube_cells}
                  aria-describedby="exploration-cube-description"
                  required
                />
              </label>
              <small id="exploration-cube-description">Checked when applying cube bounds.</small>
            </div>
            <button type="submit">Save exploration limits</button>
          </fieldset>
        </form>
      )}
      {request.error && <p className="settings-feedback" role="alert">{request.error}</p>}
      {request.message && <p className="settings-feedback" role="status">{request.message}</p>}
    </section>
  )
}
