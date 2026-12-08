import { useEffect, useState } from 'react'
import { deviceName } from '../lib/devicePresentation'
import type { ComputerData } from '../lib/worldState'
import { pathfindingJobName } from './useSharedPathfindingJobs'
import type { SharedPathfindingJob } from './useSharedPathfindingJobs'
import { useStoredPreference } from './useStoredPreference'

export type PathfindingExplorerRow = {
  id: number
  kind: 'shared' | 'legacy'
  name: string
  detail: string
  searchText: string
  canRename: boolean
}

export function pathfindingExplorerKey({ kind, id }: Pick<PathfindingExplorerRow, 'kind' | 'id'>): string {
  return `pathfinding:${kind}:${id}`
}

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
    // Legacy jobs opened in this session remain available if storage is blocked.
  }
  return ids
}

function parseLegacyNames(raw: string | null): Record<number, string> {
  const value: unknown = raw ? JSON.parse(raw) : null
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([id, name]) =>
    /^\d+$/.test(id) && typeof name === 'string' && name.trim() && name.length <= 100))
}

export function usePathfindingExplorerRows(
  computers: readonly ComputerData[],
  sharedJobs: readonly SharedPathfindingJob[],
  storagePrefix: string,
  activeTurtleId?: number
): { rows: PathfindingExplorerRow[]; renameLegacy: (id: number, name: string) => void } {
  const [history, setHistory] = useState(() => ({ storagePrefix, ids: storedDraftIds(storagePrefix) }))
  useEffect(() => {
    setHistory((previous) => {
      const sameScope = previous.storagePrefix === storagePrefix
      if (sameScope && (activeTurtleId === undefined || previous.ids.has(activeTurtleId))) return previous
      const ids = sameScope ? new Set(previous.ids) : storedDraftIds(storagePrefix)
      if (activeTurtleId !== undefined) ids.add(activeTurtleId)
      return { storagePrefix, ids }
    })
  }, [activeTurtleId, storagePrefix])
  const draftIds = history.storagePrefix === storagePrefix ? history.ids : undefined
  const [legacyNames, updateLegacyNames] = useStoredPreference(`${storagePrefix}names`, parseLegacyNames)
  const byId = new Map(computers.map((computer) => [computer.id, computer]))
  const assigned = new Set(sharedJobs.flatMap(({ computer_ids }) => computer_ids))
  const sharedRows: PathfindingExplorerRow[] = sharedJobs.map((job) => {
    const name = pathfindingJobName(job)
    const turtles = job.computer_ids.map((id) => {
      const computer = byId.get(id)
      return computer ? deviceName(computer) : `Turtle #${id}`
    })
    const detail = turtles.join(', ') || 'Unassigned'
    return {
      id: job.id,
      kind: 'shared',
      name,
      detail,
      canRename: job.can_edit,
      searchText: `Pathfinding ${name} #${job.id} ${detail} ${job.computer_ids.map((id) => `#${id}`).join(' ')}`
    }
  })
  const legacyRows: PathfindingExplorerRow[] = computers
    .filter((computer) => !assigned.has(computer.id) &&
      (computer.id === activeTurtleId || draftIds?.has(computer.id) || !!computer.exploration_status))
    .map((computer) => {
      const name = legacyNames[computer.id] ?? `Pathfinding — ${deviceName(computer)}`
      return {
        id: computer.id,
        kind: 'legacy',
        name,
        detail: computer.exploration_status?.replaceAll('_', ' ') || 'Saved turtle draft',
        canRename: true,
        searchText: `Pathfinding ${name} ${deviceName(computer)} #${computer.id}`
      }
    })
  return {
    rows: [...sharedRows, ...legacyRows],
    renameLegacy: (id, name) => updateLegacyNames((previous) => ({ ...previous, [id]: name }))
  }
}
