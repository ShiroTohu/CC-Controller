import { useEffect, useState } from 'react'
import { IconRouteSquare2 } from '@tabler/icons-react'
import { pathfindingJobName } from '../hooks/useSharedPathfindingJobs'
import type { SharedPathfindingJob } from '../hooks/useSharedPathfindingJobs'
import { deviceName, matchesExplorerName } from '../lib/devicePresentation'
import type { ComputerData } from '../lib/worldState'

function storedDraftIds(prefix: string): Set<number> {
  const ids = new Set<number>()
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue
      const suffix = key.slice(prefix.length)
      const id = Number(suffix)
      if (/^\d+$/.test(suffix) && Number.isSafeInteger(id)) ids.add(id)
    }
  } catch {
    // The list still tracks jobs opened in this session when storage is blocked.
  }
  return ids
}

export function PathfindingJobsExplorer({
  computers,
  sharedJobs = [],
  selectedJobId,
  storagePrefix,
  activeTurtleId,
  search,
  onOpen,
  onOpenShared
}: {
  computers: readonly ComputerData[]
  sharedJobs?: readonly SharedPathfindingJob[]
  selectedJobId?: number | null
  storagePrefix: string
  activeTurtleId?: number
  search: string
  onOpen: (id: number) => void
  onOpenShared?: (id: number) => void
}): React.JSX.Element | null {
  const [draftIds, setDraftIds] = useState(() => storedDraftIds(storagePrefix))
  useEffect(() => {
    if (activeTurtleId !== undefined) {
      setDraftIds((previous) =>
        previous.has(activeTurtleId) ? previous : new Set([...previous, activeTurtleId])
      )
    }
  }, [activeTurtleId])
  const byId = new Map(computers.map((computer) => [computer.id, computer]))
  const assigned = new Set(sharedJobs.flatMap(({ computer_ids }) => computer_ids))
  const sharedRows = sharedJobs.flatMap((job) => {
    const name = pathfindingJobName(job)
    const turtles = job.computer_ids.map((id) => {
      const computer = byId.get(id)
      return computer ? deviceName(computer) : `Turtle #${id}`
    })
    if (!matchesExplorerName(`Pathfinding ${name} #${job.id} ${turtles.join(' ')} ${
      job.computer_ids.map((id) => `#${id}`).join(' ')
    }`, search)) return []
    return [{ job, name, turtles: turtles.join(', ') || 'Unassigned' }]
  })
  const legacyRows = computers.filter((computer) =>
    !assigned.has(computer.id) &&
    (computer.id === activeTurtleId || draftIds.has(computer.id) || !!computer.exploration_status) &&
    matchesExplorerName(`Pathfinding job ${deviceName(computer)} #${computer.id}`, search)
  )
  if (!sharedRows.length && !legacyRows.length) return null
  return (
    <section className="explorer-job-plans" data-interaction-mode="pathfinding" aria-label="Pathfinding jobs">
      <strong>Pathfinding jobs</strong>
      {sharedRows.map(({ job, name, turtles }) => (
        <button
          key={`shared:${job.id}`}
          type="button"
          data-pathfinding-job-id={job.id}
          data-shared-pathfinding-job-id={job.id}
          aria-pressed={selectedJobId === job.id}
          title={`${name} · ${turtles}`}
          onClick={() => onOpenShared?.(job.id)}
        >
          <IconRouteSquare2 size={18} aria-hidden="true" />
          <span>{name}</span>
          <small>{turtles}</small>
        </button>
      ))}
      {legacyRows.map((computer) => (
        <button
          key={`legacy:${computer.id}`}
          type="button"
          data-pathfinding-job-id={computer.id}
          data-legacy-pathfinding-turtle-id={computer.id}
          onClick={() => onOpen(computer.id)}
        >
          <IconRouteSquare2 size={18} aria-hidden="true" />
          <span>{deviceName(computer)}</span>
          {computer.exploration_status && <small>{computer.exploration_status.replaceAll('_', ' ')}</small>}
        </button>
      ))}
    </section>
  )
}
