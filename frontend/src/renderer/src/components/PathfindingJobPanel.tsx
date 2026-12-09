import { useId } from 'react'
import type { ReactNode } from 'react'
import {
  IconDeviceFloppy,
  IconPlayerPause,
  IconPlayerPlay,
  IconRouteSquare2,
  IconTerminal2
} from '@tabler/icons-react'
import { pathfindingJobName } from '../hooks/useSharedPathfindingJobs'
import type { SharedPathfindingJob } from '../hooks/useSharedPathfindingJobs'
import { deviceName } from '../lib/devicePresentation'
import type { ComputerData } from '../lib/worldState'
import { MiningPanelSection } from './MiningPanelSection'
import '../assets/mining-focus-panel.css'
import '../assets/pathfinding-job-panel.css'

function turtleStatus(job: SharedPathfindingJob, id: number, computer?: ComputerData): string {
  if (!computer?.online) return 'Offline'
  if (job.active && job.active_computer_id === id) {
    return computer.program_status === 'pausing' ? 'Pausing' : 'Surveying'
  }
  if (!computer.program_control) return 'Update required'
  if (computer.program_status === 'manual') return 'Manual control'
  if (computer.program_status && computer.program_status !== 'idle') return 'Busy'
  return job.paused_computer_ids?.includes(id) ? 'Paused' : 'Online'
}

export function PathfindingJobPanel({
  job,
  computers,
  targetId,
  onSelectTurtle,
  busy,
  unapplied,
  preview,
  region,
  regionSummary,
  revealRegion,
  survey,
  surveySummary,
  message,
  action
}: {
  job: SharedPathfindingJob
  computers: readonly ComputerData[]
  targetId: number | null | undefined
  onSelectTurtle: (id: number) => void
  busy: boolean
  unapplied: boolean
  preview: ReactNode
  region: ReactNode
  regionSummary: string
  revealRegion: string
  survey: ReactNode
  surveySummary: string
  message: string
  action: {
    kind: 'apply' | 'start' | 'pause'
    label: string
    blocker: string
    run: () => void
  }
}): React.JSX.Element {
  const rosterName = useId()
  const byId = new Map(computers.map((computer) => [computer.id, computer]))
  const target = targetId == null ? undefined : byId.get(targetId)
  const unselectedLabel = job.active ? 'Active turtle unavailable' : 'Unassigned'
  const targetName = target
    ? deviceName(target)
    : targetId == null
      ? unselectedLabel
      : `Turtle #${targetId}`
  const name = pathfindingJobName(job)
  let status = 'Ready'
  if (job.active) status = target?.program_status === 'pausing' ? 'Pausing' : 'Surveying'
  else if (unapplied) status = 'Draft'
  else if (job.completed) status = 'Completed'
  else if (job.paused_computer_ids?.length) status = 'Paused'
  const ActionIcon = { apply: IconDeviceFloppy, pause: IconPlayerPause, start: IconPlayerPlay }[
    action.kind
  ]

  return (
    <section className="mining-focus-panel pathfinding-panel" aria-label="Exploration region">
      <header className="mining-focus-header">
        <span className="mining-focus-label">
          <IconRouteSquare2 size={16} aria-hidden="true" /> Pathfinding
        </span>
        <div className="mining-focus-heading">
          <h2 title={name}>{name}</h2>
          <span className="mining-focus-status" data-status={status.toLowerCase()}>
            {status}
          </span>
        </div>
        <p className="mining-focus-turtle">
          <IconTerminal2 size={16} stroke={1.5} aria-hidden="true" /> {targetName}
        </p>
      </header>
      <div className="mining-focus-body">
        {preview}
        <MiningPanelSection
          title="Region"
          summary={regionSummary}
          defaultOpen
          reveal={revealRegion}
        >
          {region}
        </MiningPanelSection>
        {survey && (
          <MiningPanelSection title="Survey" summary={surveySummary} defaultOpen>
            {survey}
          </MiningPanelSection>
        )}
        <MiningPanelSection title="Assigned turtles" summary={job.computer_ids.length} defaultOpen>
          {job.computer_ids.length ? (
            <>
              <fieldset className="pathfinding-roster" disabled={busy || job.active}>
                <legend>Run with</legend>
                <div className="pathfinding-roster-list">
                  {job.computer_ids.map((id) => {
                    const computer = byId.get(id)
                    const rowStatus = turtleStatus(job, id, computer)
                    return (
                      <label className="pathfinding-turtle-row" key={id}>
                        <input
                          type="radio"
                          name={rosterName}
                          checked={id === targetId}
                          onChange={() => onSelectTurtle(id)}
                        />
                        <span className="pathfinding-turtle-name">
                          <IconTerminal2 size={16} stroke={1.5} aria-hidden="true" />
                          {computer ? deviceName(computer) : `Turtle #${id}`}
                        </span>
                        <small data-status={rowStatus.toLowerCase()}>{rowStatus}</small>
                      </label>
                    )
                  })}
                </div>
              </fieldset>
              <small>One turtle runs this job at a time.</small>
            </>
          ) : (
            <p>Choose this job in a turtle’s Assign to menu.</p>
          )}
        </MiningPanelSection>
      </div>
      <footer className="mining-focus-footer">
        <div role="status" className="pathfinding-action-status">
          {busy ? <p>Waiting for the server…</p> : action.blocker && <p>{action.blocker}</p>}
          {message && message !== action.blocker && <p>{message}</p>}
        </div>
        <button
          type="button"
          className="mining-focus-primary"
          data-action={action.kind}
          disabled={busy || !!action.blocker}
          onClick={action.run}
        >
          <ActionIcon size={16} aria-hidden="true" /> {action.label}
        </button>
      </footer>
    </section>
  )
}
