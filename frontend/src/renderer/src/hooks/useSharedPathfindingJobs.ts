import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { explorationRuns } from '../lib/explorationRegion'
import type {
  AppliedExplorationRegion,
  ExactExplorationRegion,
  ExplorationCube,
  ExplorationRegion
} from '../lib/explorationRegion'
import { MINE_AXES } from '../lib/mineSelection'
import type { MinePoint } from '../lib/mineSelection'
import { useExplorationRegionUpdates } from './useExplorationRegionUpdates'
import type { ExplorationRegionChange, ExplorationRegionUpdate } from './useExplorationRegionUpdates'

export interface SharedPathfindingJob extends AppliedExplorationRegion {
  id: number
  name: string
  survey_mode?: PathfindingSurveyMode
  use_geo_scanner?: boolean
  computer_ids: number[]
  active_computer_id: number | null
  paused_computer_ids?: number[]
  active: boolean
  completed?: boolean
  can_edit: boolean
}

export function pathfindingJobName(job: SharedPathfindingJob): string {
  return job.name === 'Pathfinding Job' ? `Pathfinding job #${job.id}` : job.name
}

export type PathfindingAction = 'start' | 'pause'
export type PathfindingSurveyMode = 'terrain' | 'exact'
export type PathfindingFillBounds = {
  seed: MinePoint
  lower: MinePoint
  upper: MinePoint
  layer_only?: boolean
}

type ScopeRequest = {
  context: string
  scope: string
  controller: AbortController
  mutation: number
  busy: boolean
}

const noJobs: SharedPathfindingJob[] = []

function sameIds(left: readonly number[] = [], right: readonly number[] = []): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

export function sameExplorationRegion(left: ExplorationRegion | null, right: ExplorationRegion | null): boolean {
  if (left === right) return true
  if (!left || !right || ('boxes' in left) !== ('boxes' in right)) return false
  if ('boxes' in left && 'boxes' in right) {
    if (left.boxes.length !== right.boxes.length) return false
    if (!left.boxes.every(({ lower, upper }, index) => {
      const other = right.boxes[index]
      return MINE_AXES.every((axis) => lower[axis] === other.lower[axis] && upper[axis] === other.upper[axis])
    })) return false
  }
  const oldRuns = explorationRuns(left)
  const newRuns = explorationRuns(right)
  if (!oldRuns || !newRuns) return oldRuns === newRuns
  return oldRuns.length === newRuns.length &&
    newRuns.every(({ y, z, min_x, max_x }, index) => {
      const previous = oldRuns[index]
      return y === previous.y && z === previous.z && min_x === previous.min_x && max_x === previous.max_x
    })
}

function reuseJobs(previous: SharedPathfindingJob[], jobs: SharedPathfindingJob[]): SharedPathfindingJob[] {
  const byId = new Map(previous.map((job) => [job.id, job]))
  const next = jobs.map((job) => {
    const old = byId.get(job.id)
    if (!old || !sameExplorationRegion(old.region, job.region)) return job
    if (old.name === job.name && old.survey_mode === job.survey_mode &&
      old.use_geo_scanner === job.use_geo_scanner &&
      old.supports_cube_bounds === job.supports_cube_bounds && old.active === job.active &&
      old.completed === job.completed &&
      old.active_computer_id === job.active_computer_id && old.can_edit === job.can_edit &&
      sameIds(old.computer_ids, job.computer_ids) &&
      sameIds(old.paused_computer_ids, job.paused_computer_ids)) return old
    return { ...job, region: old.region }
  })
  return previous.length === next.length && next.every((job, index) => previous[index] === job)
    ? previous
    : next
}

/** `context` includes controller, account, world and dimension; `scope` is the world query string. */
export function useSharedPathfindingJobs(context: string, scope: string): {
  jobs: readonly SharedPathfindingJob[]
  error: string
  pending: boolean
  create: (name?: string) => Promise<SharedPathfindingJob>
  rename: (jobId: number, name: string) => Promise<SharedPathfindingJob>
  deleteJob: (jobId: number) => Promise<void>
  assign: (computerId: number, jobId: number | null) => Promise<void>
  assignMany: (jobId: number, computerIds: readonly number[]) => Promise<void>
  splitCube: (jobId: number, cube: ExplorationCube, expectedBoxes: readonly ExplorationCube[]) => Promise<SharedPathfindingJob>
  regionUpdates: ReadonlyMap<number, ExplorationRegionUpdate>
  queueRegionUpdate: (jobId: number, change: ExplorationRegionChange) => void
  setGeoScanner: (jobId: number, enabled: boolean) => Promise<SharedPathfindingJob>
  fillRegion: (jobId: number, bounds: PathfindingFillBounds) => Promise<ExactExplorationRegion>
  control: (jobId: number, computerId: number, action: PathfindingAction) => Promise<void>
} {
  const root = '/exploration/jobs'
  const request = useRef<ScopeRequest | null>(null)
  const [snapshot, setSnapshot] = useState({ context, scope, jobs: noJobs, error: '' })
  const [pending, setPending] = useState(false)
  useLayoutEffect(() => {
    const current = { context, scope, controller: new AbortController(), mutation: 0, busy: false }
    request.current = current
    setPending(false)
    return () => {
      current.controller.abort()
      request.current = null
    }
  }, [context, scope])
  const refresh = useCallback(async (current: ScopeRequest): Promise<void> => {
    const { mutation, controller } = current
    const isCurrent = (): boolean => request.current === current && current.mutation === mutation
    try {
      const jobs = await api<SharedPathfindingJob[]>(
        `${root}?${current.scope}`, 'GET', undefined, undefined, controller.signal
      )
      if (isCurrent()) setSnapshot((previous) => {
        const next = reuseJobs(previous.context === current.context && previous.scope === current.scope
          ? previous.jobs : noJobs, jobs)
        return previous.jobs === next && !previous.error && previous.context === current.context &&
          previous.scope === current.scope
          ? previous
          : { context: current.context, scope: current.scope, jobs: next, error: '' }
      })
    } catch (error) {
      if (isCurrent()) setSnapshot((previous) => ({
        context: current.context,
        scope: current.scope,
        jobs: previous.context === current.context && previous.scope === current.scope ? previous.jobs : noJobs,
        error: error instanceof Error ? error.message : 'Could not load Pathfinding jobs'
      }))
    }
  }, [])
  useEffect(() => {
    const current = request.current
    if (!scope || !current) return
    let timer: ReturnType<typeof setTimeout>
    const poll = async (): Promise<void> => {
      if (!current.busy) await refresh(current)
      if (!current.controller.signal.aborted) timer = setTimeout(() => void poll(), 3000)
    }
    void poll()
    return () => clearTimeout(timer)
  }, [context, refresh, scope])
  const currentRequest = useCallback((): ScopeRequest => {
    const current = request.current
    if (!current || current.context !== context || current.scope !== scope || !scope)
      throw new Error('The current world changed.')
    return current
  }, [context, scope])
  const upsert = useCallback((job: SharedPathfindingJob, current: ScopeRequest): void => {
    setSnapshot((previous) => {
      const jobs = previous.context === current.context && previous.scope === current.scope
        ? previous.jobs : noJobs
      return {
        context: current.context,
        scope: current.scope,
        jobs: reuseJobs(jobs, [...jobs.filter(({ id }) => id !== job.id), job].sort((a, b) => a.id - b.id)),
        error: ''
      }
    })
  }, [])
  const mutate = useCallback(async <T,>(
    path: string,
    method: string,
    body: unknown,
    update?: (result: T, current: ScopeRequest) => void
  ): Promise<T> => {
    const current = currentRequest()
    if (current.busy) throw new Error('A Pathfinding request is already pending.')
    current.busy = true
    current.mutation++
    setPending(true)
    try {
      const result = await api<T>(`${path}?${scope}`, method, body, undefined, current.controller.signal)
      current.controller.signal.throwIfAborted()
      if (update) update(result, current)
      else await refresh(current)
      current.controller.signal.throwIfAborted()
      return result
    } finally {
      current.busy = false
      if (request.current === current) setPending(false)
    }
  }, [currentRequest, refresh, scope])
  const ready = snapshot.context === context && snapshot.scope === scope
  const updateRegion = useCallback((jobId: number, change: ExplorationRegionChange) =>
    mutate(`${root}/${jobId}`, 'PATCH', change, upsert), [mutate, upsert])
  const regionUpdates = useExplorationRegionUpdates(
    context,
    (id) => ready && !pending && !request.current?.busy &&
      snapshot.jobs.some((job) => job.id === id && job.can_edit && !job.active),
    updateRegion
  )
  const create = useCallback((name?: string) =>
    mutate(root, 'POST', name ? { name } : {}, upsert), [mutate, upsert])
  const rename = (jobId: number, name: string): Promise<SharedPathfindingJob> =>
    mutate(`${root}/${jobId}`, 'PATCH', { name }, upsert)
  const deleteJob = (jobId: number): Promise<void> =>
    mutate(`${root}/${jobId}`, 'DELETE', undefined, (_result, current) => {
      regionUpdates.discard(jobId)
      setSnapshot((previous) => ({
        context: current.context,
        scope: current.scope,
        jobs: previous.jobs.filter(({ id }) => id !== jobId),
        error: ''
      }))
    })
  const setGeoScanner = useCallback((jobId: number, enabled: boolean): Promise<SharedPathfindingJob> =>
    mutate(`${root}/${jobId}`, 'PATCH', { use_geo_scanner: enabled }, upsert), [mutate, upsert])
  const assign = useCallback(async (computerId: number, jobId: number | null): Promise<void> => {
    await mutate(`/exploration/assignment/${computerId}`, 'PUT', { job_id: jobId })
  }, [mutate])
  const assignMany = (jobId: number, computerIds: readonly number[]): Promise<void> =>
    mutate(`${root}/${jobId}/assignments`, 'PUT', { computer_ids: computerIds })
  const splitCube = (jobId: number, cube: ExplorationCube, expectedBoxes: readonly ExplorationCube[]): Promise<SharedPathfindingJob> =>
    mutate(`${root}/${jobId}/split-cube`, 'POST', { cube, expected_boxes: expectedBoxes })
  const fillRegion = useCallback(async (jobId: number, bounds: PathfindingFillBounds): Promise<ExactExplorationRegion> => {
    const { controller } = currentRequest()
    const { region } = await api<{ region: ExactExplorationRegion }>(
      `${root}/${jobId}/fill?${scope}`, 'POST', bounds, undefined, controller.signal
    )
    controller.signal.throwIfAborted()
    return region
  }, [currentRequest, scope])
  const control = useCallback(async (
    jobId: number, computerId: number, action: PathfindingAction
  ): Promise<void> => {
    await mutate(`/computers/${computerId}/program`, 'POST', {
      program: 'explorer', action, pathfinding_job_id: jobId
    })
  }, [mutate])
  return { jobs: ready ? snapshot.jobs : noJobs, error: ready ? snapshot.error : '',
    pending, create, rename, deleteJob, assign, assignMany, splitCube,
    regionUpdates: regionUpdates.updates, queueRegionUpdate: regionUpdates.queue,
    setGeoScanner, fillRegion, control }
}
