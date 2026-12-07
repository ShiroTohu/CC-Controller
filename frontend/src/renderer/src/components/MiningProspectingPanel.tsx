import { useLayoutEffect, useRef, useState } from 'react'
import type { useMiningJobs } from '../hooks/useMiningJobs'
import { deviceName } from '../lib/devicePresentation'
import { formatMinePoint } from '../lib/mineSelection'
import type { MinePoint } from '../lib/mineSelection'
import {
  DEFAULT_PROSPECTING_RADIUS,
  MAX_PROSPECTING_RADIUS,
  PROSPECTING_ORES,
  prospectingError
} from '../lib/miningProspecting'
import type { ComputerData } from '../lib/worldState'

export function MiningProspectingPanel({
  turtle,
  service,
  scope,
  live,
  enabled,
  depositPoint,
  depositError
}: {
  turtle: ComputerData
  service: ReturnType<typeof useMiningJobs>
  scope: string
  live: boolean
  enabled: boolean
  depositPoint?: MinePoint
  depositError?: string
}): React.JSX.Element {
  const [y, setY] = useState(turtle.y)
  const [radius, setRadius] = useState(DEFAULT_PROSPECTING_RADIUS)
  const [oreTypes, setOreTypes] = useState(['minecraft:iron_ore', 'minecraft:deepslate_iron_ore'])
  const [started, setStarted] = useState<number>()
  const lease = useRef<object | null>(null)
  useLayoutEffect(() => {
    lease.current = enabled && live && turtle.online ? {} : null
    return () => {
      lease.current = null
    }
  }, [
    scope,
    turtle.id,
    turtle.x,
    turtle.y,
    turtle.z,
    turtle.online,
    enabled,
    live,
    y,
    radius,
    oreTypes,
    depositPoint,
    depositError
  ])
  const candidate = service.candidates?.find((row) => row.computer_id === turtle.id)
  const existing = service.jobs?.find(
    (job) => job.computer_id === turtle.id && !['cancelled', 'completed'].includes(job.status)
  )
  const error = depositError || prospectingError(y, radius, oreTypes, turtle)
  const ready =
    enabled &&
    live &&
    turtle.online &&
    candidate?.ready &&
    !existing &&
    !service.candidateError &&
    !service.jobError &&
    !!service.jobs &&
    !service.pending &&
    !error
  return (
    <section className="mining-draft" aria-label="Autonomous ore prospecting">
      <header>
        <strong>Autonomous ore prospecting</strong>
      </header>
      <p>
        Selected turtle: {deviceName(turtle)} (#{turtle.id}) · {formatMinePoint(turtle)}
      </p>
      <p>
        Seek fresh ores without mapped targets. Dig only the selected ores and approved ordinary
        host rock on one exact Y. Natural and player-placed host rock are indistinguishable.
      </p>
      <fieldset disabled={service.pending}>
        <legend>Search permission</legend>
        <label>
          Prospecting Y
          <input
            type="number"
            min={-64}
            max={319}
            step={1}
            value={Number.isFinite(y) ? y : ''}
            onChange={(event) => setY(event.currentTarget.valueAsNumber)}
          />
        </label>
        <label>
          Prospecting radius
          <input
            type="number"
            min={1}
            max={MAX_PROSPECTING_RADIUS}
            step={1}
            value={Number.isFinite(radius) ? radius : ''}
            onChange={(event) => setRadius(event.currentTarget.valueAsNumber)}
          />
        </label>
        <small>
          Default {DEFAULT_PROSPECTING_RADIUS}, maximum {MAX_PROSPECTING_RADIUS} blocks in X and Z
          from the confirmed home (a square, inclusive). Travel to Y uses inspected air only, within
          that radius; no off-level shaft digging.
        </small>
        <details>
          <summary>Approved host rock</summary>
          <small>
            Only stone, granite, diorite, andesite, deepslate, tuff, calcite, netherrack,
            blackstone, basalt, and end stone. Containers, devices, fluids, gravity blocks, and
            other ores are not included.
          </small>
        </details>
        <details>
          <summary>Ore block filter ({oreTypes.length})</summary>
          {PROSPECTING_ORES.map((ore) => (
            <label className="mining-check" key={ore}>
              <input
                type="checkbox"
                checked={oreTypes.includes(ore)}
                onChange={(event) =>
                  setOreTypes(
                    event.currentTarget.checked
                      ? [...oreTypes, ore]
                      : oreTypes.filter((value) => value !== ore)
                  )
                }
              />
              {ore}
            </label>
          ))}
        </details>
        <small>Selected: {oreTypes.join(', ') || 'None'}</small>
      </fieldset>
      {error && <p role="status">{error}</p>}
      {existing ? (
        <p role="status">
          Job #{existing.id}: {existing.status} · {existing.reason}. Use Mining jobs for Pause,
          Resume, Cancel, and recovery. Finish or cancel it before another job.
        </p>
      ) : (
        !candidate?.ready && (
          <p role="status">{candidate?.reason || 'Checking selected turtle readiness…'}</p>
        )
      )}
      {!enabled && <p>Finish the open mining preview before starting prospecting.</p>}
      <p>
        {depositPoint
          ? `Unloads at ${formatMinePoint(depositPoint)} and returns home when it needs fuel.`
          : 'Returns home through verified air when full or low on fuel; unload/refuel and Resume.'}
        {' '}Protected blocks and unreachable areas can pause the job for review.
      </p>
      <button
        type="button"
        disabled={!ready}
        onClick={() => {
          const ticket = lease.current
          if (!ready || !ticket) return
          void service
            .start(
              {
                kind: 'prospecting',
                computer_id: turtle.id,
                expected_home: { x: turtle.x, y: turtle.y, z: turtle.z },
                deposit_point: depositPoint,
                y,
                radius,
                ore_types: [...oreTypes]
              },
              { isCurrent: () => lease.current === ticket }
            )
            .then((result) => {
              if (result && lease.current === ticket) setStarted(result.job.id)
            })
        }}
      >
        Start bounded prospecting
      </button>
      {started && (
        <p role="status">
          Prospecting job #{started} submitted. Progress and controls are in Mining jobs.
        </p>
      )}
    </section>
  )
}
