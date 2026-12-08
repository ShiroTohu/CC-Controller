import { useMemo } from 'react'
import { deviceName } from '../lib/devicePresentation'
import type { ComputerData } from '../lib/worldState'
import { pathfindingJobName } from './useSharedPathfindingJobs'
import type { SharedPathfindingJob } from './useSharedPathfindingJobs'

export type PathfindingExplorerRow = {
  id: number
  name: string
  detail: string
  searchText: string
  canEdit: boolean
  active: boolean
  completed: boolean
}

export function pathfindingExplorerKey(id: number): string {
  return `pathfinding:shared:${id}`
}

export function usePathfindingExplorerRows(
  computers: readonly ComputerData[],
  jobs: readonly SharedPathfindingJob[]
): PathfindingExplorerRow[] {
  return useMemo(() => {
    const byId = new Map(computers.map((computer) => [computer.id, computer]))
    return jobs.map((job) => {
      const name = pathfindingJobName(job)
      const turtles = job.computer_ids.map((id) => {
        const computer = byId.get(id)
        return computer ? deviceName(computer) : `Turtle #${id}`
      })
      const detail = turtles.join(', ') || 'Unassigned'
      return {
        id: job.id,
        name,
        detail,
        canEdit: job.can_edit,
        active: job.active,
        completed: job.completed === true,
        searchText: `Pathfinding ${name} #${job.id} ${detail} ${job.computer_ids.map((id) => `#${id}`).join(' ')}`
      }
    })
  }, [computers, jobs])
}
