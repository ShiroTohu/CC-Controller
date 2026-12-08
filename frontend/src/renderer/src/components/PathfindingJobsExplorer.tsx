import { useEffect, useState } from 'react'
import { IconRouteSquare2 } from '@tabler/icons-react'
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
  storagePrefix,
  activeTurtleId,
  search,
  onOpen
}: {
  computers: readonly ComputerData[]
  storagePrefix: string
  activeTurtleId?: number
  search: string
  onOpen: (id: number) => void
}): React.JSX.Element | null {
  const [draftIds, setDraftIds] = useState(() => storedDraftIds(storagePrefix))
  useEffect(() => {
    if (activeTurtleId !== undefined) {
      setDraftIds((previous) =>
        previous.has(activeTurtleId) ? previous : new Set([...previous, activeTurtleId])
      )
    }
  }, [activeTurtleId])
  const jobs = computers.filter((computer) =>
    (computer.id === activeTurtleId || draftIds.has(computer.id) || !!computer.exploration_status) &&
    matchesExplorerName(`Pathfinding job ${deviceName(computer)} #${computer.id}`, search)
  )
  if (!jobs.length) return null
  return (
    <section className="explorer-job-plans" data-interaction-mode="pathfinding" aria-label="Pathfinding jobs">
      <strong>Pathfinding jobs</strong>
      {jobs.map((computer) => (
        <button
          key={computer.id}
          type="button"
          data-pathfinding-job-id={computer.id}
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
