import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, APIError, getCsrfToken } from '../lib/api.ts'
import { controllerOrigin } from '../lib/apiServer.ts'
import type { MinePoint, MineSelection, MiningDraft } from '../lib/mineSelection'
import type {
  ChunkQuarryPlan,
  ExactQuarryPlan,
  MiningDraftRevision,
  QuarryPlan
} from '../lib/miningArea'
import type { AccessCorridor } from '../lib/miningAccess'
import { canRemoveMiningJob, commonMiningActions } from '../lib/miningJobActions.ts'
import type { MiningAction } from '../lib/miningJobActions.ts'
import type { MiningRun } from '../lib/miningGeometry'
import type { ProspectingConfirmation } from '../lib/miningProspecting'
import { useStoredPreference } from './useStoredPreference.ts'
import { parseHiddenIds } from '../lib/visibilityPreferences.ts'

export interface MiningCandidate {
  computer_id: number
  ready: boolean
  reason: string | null
}

export interface MiningJob {
  id: number
  name?: string
  kind?: 'mine' | 'quarry'
  computer_id: number
  status: string
  reason: string
  home: MinePoint
  total: number
  mined: number
  skipped: number
  deposit_point?: MinePoint | null
}

export function miningJobName(job: MiningJob): string {
  return job.name ?? `${job.kind === 'quarry' ? 'Quarry' : 'Mine'} job #${job.id}`
}

type JobRegion = ({ loading: true } | { runs: MiningRun[] } | { error: string }) & {
  version: string
}

const regionVersion = (job: MiningJob): string => `${job.status}:${job.mined}:${job.skipped}`

export interface MiningRecoveryAction {
  job_token: string
  action_token: string | null
  sequence: number
  kind: string
  target: MinePoint | null
}

export type MiningDraftForReview = {
  draft?: MiningDraftRevision
  name?: string
  previewOpen?: boolean
  geometryError?: string
} & (
  | { kind: 'mine'; selection: MineSelection; previewOpen: boolean }
  | { kind: 'quarry'; plan: ChunkQuarryPlan }
  | { kind: 'quarry'; plan: ExactQuarryPlan; draft: MiningDraftRevision; previewOpen: boolean }
)

export type MiningConfirmation = {
  computer_id: number
  name?: string
  expected_home: MinePoint
  deposit_point?: MinePoint
} & (
  | { kind: 'mine'; selection: MineSelection; confirmed_access?: AccessCorridor }
  | { kind: 'quarry'; plan: QuarryPlan }
)

export type MiningStart = MiningConfirmation | ProspectingConfirmation

export interface MiningConfirmed {
  job: MiningJob
  draft?: MiningDraftRevision
}

export interface BatchMineAssignment {
  draft: MiningDraft
  request: { kind: 'mine'; computer_id: number; expected_home: MinePoint; selection: MineSelection }
}

export interface BatchMineSaved {
  draft: MiningDraft
  job: MiningJob
}

interface MiningReviewOperation {
  draft?: MiningDraftRevision
  isCurrent: () => boolean
}

export interface QuarryEntry {
  entry: MinePoint | null
  reason: string | null
}

const pollInterval = 3000
const maxControlWait = 5000
const maxRegionRequests = 4

function controlRetryDelay(header: string | undefined): number | undefined {
  const value = header?.trim()
  if (!value || !/^(?:\d+$|[a-z]{3})/i.test(value)) return undefined
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(delay) ? Math.max(0, delay) : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'The request could not be completed.'
}

/** Only the two confirmation requests share the original, explicitly bound session token. */
export async function submitMiningJob(
  scope: string,
  { kind, ...confirmation }: MiningStart,
  isCurrent: () => boolean,
  csrfToken = getCsrfToken()
): Promise<{ job: MiningJob; started: boolean; error?: string } | undefined> {
  if (!isCurrent()) return
  if (!csrfToken || csrfToken !== getCsrfToken())
    throw new Error('The authenticated browser session is unavailable. Sign in and review again.')
  const session = { csrfToken }
  const path =
    kind === 'prospecting'
      ? '/mining/prospecting/jobs'
      : kind === 'quarry'
        ? '/mining/quarry/jobs'
        : '/mining/jobs'
  const saved = await api<MiningJob>(`${path}?${scope}`, 'POST', confirmation, session)
  if (!saved || !Number.isInteger(saved.id) || saved.id <= 0)
    throw new Error('The server did not return a saved job ID.')
  if (!isCurrent() || getCsrfToken() !== csrfToken) return { job: saved, started: false }
  try {
    const job = await api<MiningJob>(
      `/mining/jobs/${saved.id}/control?${scope}`,
      'POST',
      { action: 'resume' },
      session
    )
    if (job?.id !== saved.id) throw new Error('The server did not return the resumed job.')
    return { job, started: true }
  } catch (error) {
    return {
      job: saved,
      started: false,
      error: `Job #${saved.id} was saved, but starting it was not confirmed: ${messageOf(error)} Check its latest status before using Resume.`
    }
  }
}

export function useMiningJobs(
  scope: string,
  inspectCandidates: boolean,
  accountId: number,
  { showOverlays, removedJobs }: { showOverlays: boolean; removedJobs: ReadonlySet<number> }
): {
  jobs: MiningJob[] | null
  candidates: MiningCandidate[] | null
  jobError: string
  candidateError: string
  actionError: string
  pending: boolean
  refreshing: boolean
  regions: ReadonlyMap<number, JobRegion>
  hiddenRegions: ReadonlySet<number>
  toggleRegion: (id: number) => void
  refresh: () => void
  deleteJob: (id: number) => Promise<void>
  previewQuarryEntry: (
    review: Extract<MiningConfirmation, { kind: 'quarry' }>,
    isCurrent: () => boolean
  ) => Promise<QuarryEntry | undefined>
  start: (
    confirmation: MiningStart,
    review?: MiningReviewOperation
  ) => Promise<MiningConfirmed | undefined>
  startBatch: (
    assignments: readonly BatchMineAssignment[],
    isCurrent: (assignment: BatchMineAssignment) => boolean
  ) => Promise<BatchMineSaved[] | undefined>
  control: (jobs: readonly MiningJob[], action: MiningAction) => Promise<void>
  abandon: (job: MiningJob, recovery: MiningRecoveryAction) => Promise<void>
  setDeposit: (job: MiningJob, point?: MinePoint) => Promise<void>
} {
  const contextKey = `${controllerOrigin()}:${accountId}:${scope}`
  const [jobs, setJobs] = useState<MiningJob[] | null>(null)
  const [candidates, setCandidates] = useState<MiningCandidate[] | null>(null)
  const [jobError, setJobError] = useState('')
  const [candidateError, setCandidateError] = useState('')
  const [actionError, setActionError] = useState('')
  const [pending, setPending] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [regions, setRegions] = useState(() => new Map<number, JobRegion>())
  const [hiddenRegionIds, updateHiddenRegions] = useStoredPreference(
    `cc-controller.hidden-mining-regions.v1:${JSON.stringify([controllerOrigin(), accountId, scope])}`,
    parseHiddenIds
  )
  const hiddenRegions = useMemo(() => new Set(hiddenRegionIds), [hiddenRegionIds])
  const [reload, setReload] = useState(0)
  const context = useRef<{ key: string; csrf: string | undefined } | null>(null)
  const mutation = useRef<object | null>(null)
  const requestVersion = useRef(0)
  const quarryProbes = useRef(new Map<number, Promise<void>>())

  useLayoutEffect(() => {
    const current = { key: contextKey, csrf: getCsrfToken() }
    context.current = current
    setJobs(null)
    setCandidates(null)
    setJobError('')
    setCandidateError('')
    setActionError('')
    setPending(false)
    setRefreshing(false)
    setRegions(new Map())
    const invalidate = (): void => {
      context.current = null
      mutation.current = null
      requestVersion.current++
      quarryProbes.current.clear()
    }
    window.addEventListener('cc-auth-expired', invalidate)
    return () => {
      window.removeEventListener('cc-auth-expired', invalidate)
      invalidate()
    }
  }, [contextKey])

  const toggleRegion = (id: number): void => {
    updateHiddenRegions((ids) =>
      ids.includes(id) ? ids.filter((hidden) => hidden !== id) : [...ids, id]
    )
    setRegions((previous) => {
      const region = previous.get(id)
      if (!region || !('error' in region)) return previous
      const next = new Map(previous)
      next.delete(id)
      return next
    })
  }

  useEffect(() => {
    const origin = context.current
    if (!showOverlays || !jobs || origin?.key !== contextKey || origin.csrf !== getCsrfToken())
      return
    const loading = [...regions.values()].filter((region) => 'loading' in region).length
    const slots = maxRegionRequests - loading
    if (slots <= 0) return
    const requested = jobs
      .filter((job) => {
        const region = regions.get(job.id)
        return (
          region?.version !== regionVersion(job) &&
          !(region && 'loading' in region) &&
          !hiddenRegions.has(job.id) &&
          !(canRemoveMiningJob(job.status) && removedJobs.has(job.id))
        )
      })
      .slice(0, slots)
    if (!requested.length) return

    // Loading starts in batches so opening a world with history doesn't flood the API.
    setRegions((previous) => {
      const next = new Map(previous)
      for (const job of requested) next.set(job.id, { loading: true, version: regionVersion(job) })
      return next
    })
    const load = async (id: number, version: string): Promise<void> => {
      let region: JobRegion
      try {
        const { runs } = await api<{ runs: MiningRun[] }>(
          `/mining/jobs/${id}/region?${scope}`,
          'GET',
          undefined,
          { csrfToken: origin.csrf }
        )
        if (!Array.isArray(runs)) throw new Error('The server did not return a job region.')
        region = { runs, version }
      } catch (error) {
        region = { error: messageOf(error), version }
      }
      if (context.current !== origin || origin.csrf !== getCsrfToken()) return
      setRegions((previous) => {
        const next = new Map(previous)
        if (previous.get(id)?.version === version) next.set(id, region)
        return next
      })
    }
    for (const job of requested) void load(job.id, regionVersion(job))
  }, [contextKey, hiddenRegions, jobs, regions, removedJobs, scope, showOverlays])

  const previewQuarryEntry = useCallback(
    async (
      { computer_id, expected_home, plan }: Extract<MiningConfirmation, { kind: 'quarry' }>,
      isCurrent: () => boolean
    ): Promise<QuarryEntry | undefined> => {
      const origin = context.current
      if (origin?.key !== contextKey || origin.csrf !== getCsrfToken()) return
      const probes = quarryProbes.current
      const previous = probes.get(computer_id)
      // A discarded review can still hold the server's readiness check.
      const result = Promise.resolve(previous).then(() => {
        if (context.current === origin && origin.csrf === getCsrfToken() && isCurrent())
          return api<QuarryEntry>(`/mining/quarry/entry?${scope}`, 'POST', {
            computer_id,
            expected_home,
            plan
          })
        return undefined
      })
      const settled = result.then(
        () => undefined,
        () => undefined
      )
      probes.set(computer_id, settled)
      try {
        return await result
      } finally {
        if (probes.get(computer_id) === settled) probes.delete(computer_id)
      }
    },
    [contextKey, scope]
  )

  useEffect(() => {
    if (!scope || pending || context.current?.key !== contextKey) return
    const origin = context.current
    let active = true
    let timer: number
    const load = async (): Promise<void> => {
      if (context.current !== origin || origin.csrf !== getCsrfToken()) return
      const version = ++requestVersion.current
      const current = (): boolean =>
        active &&
        context.current === origin &&
        version === requestVersion.current &&
        origin.csrf === getCsrfToken()
      setRefreshing(true)
      try {
        const result = await api<MiningJob[]>(`/mining/jobs?${scope}`, 'GET', undefined, {
          csrfToken: origin.csrf
        })
        if (current()) {
          setJobs(result)
          setJobError('')
        }
      } catch (error) {
        if (current()) setJobError(messageOf(error))
      }
      if (current()) {
        setRefreshing(false)
        timer = window.setTimeout(() => void load(), pollInterval)
      }
    }
    void load()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [contextKey, pending, reload, scope])

  useEffect(() => {
    if (!scope || !inspectCandidates || pending || context.current?.key !== contextKey) return
    const origin = context.current
    let active = true
    let timer: number
    const current = (): boolean =>
      active && context.current === origin && origin.csrf === getCsrfToken() && !mutation.current
    const load = async (): Promise<void> => {
      if (!current()) return
      try {
        const result = await api<MiningCandidate[]>(`/mining/turtles?${scope}`, 'GET', undefined, {
          csrfToken: origin.csrf
        })
        if (current()) {
          setCandidates(result)
          setCandidateError('')
        }
      } catch (error) {
        if (current()) setCandidateError(messageOf(error))
      }
      if (current()) timer = window.setTimeout(() => void load(), pollInterval)
    }
    void load()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [contextKey, inspectCandidates, pending, reload, scope])

  const putJob = (job: MiningJob): void => {
    setJobs((current) => [job, ...(current ?? []).filter((row) => row.id !== job.id)])
  }
  const beginMutation = (): object | undefined => {
    if (
      mutation.current ||
      context.current?.key !== contextKey ||
      context.current.csrf !== getCsrfToken()
    )
      return
    const ticket = {}
    mutation.current = ticket
    requestVersion.current++
    setPending(true)
    setRefreshing(false)
    setActionError('')
    return ticket
  }
  const endMutation = (ticket: object): void => {
    if (mutation.current !== ticket) return
    mutation.current = null
    setPending(false)
    setReload((value) => value + 1)
  }
  const deleteJob = async (id: number): Promise<void> => {
    const ticket = beginMutation()
    if (!ticket) throw new Error('Wait for the current Mining request.')
    const csrfToken = getCsrfToken()
    try {
      await api(`/mining/jobs/${id}?${scope}`, 'DELETE', undefined, { csrfToken })
      if (mutation.current !== ticket || csrfToken !== getCsrfToken())
        throw new DOMException('The current world or account changed.', 'AbortError')
      setJobs((current) => current?.filter((job) => job.id !== id) ?? null)
      setRegions((previous) => {
        const next = new Map(previous)
        next.delete(id)
        return next
      })
    } finally {
      endMutation(ticket)
    }
  }
  const start = async (
    confirmation: MiningStart,
    review?: MiningReviewOperation
  ): Promise<MiningConfirmed | undefined> => {
    if (confirmation.kind === 'quarry' && quarryProbes.current.has(confirmation.computer_id)) return
    const ticket = beginMutation()
    if (!ticket) return
    const csrf = getCsrfToken()
    const draft = review?.draft && { ...review.draft }
    const sameSession = (): boolean => mutation.current === ticket && csrf === getCsrfToken()
    const isCurrent = (): boolean => sameSession() && (review?.isCurrent() ?? true)
    try {
      const result = await submitMiningJob(scope, confirmation, isCurrent, csrf)
      if (!result || !sameSession()) return
      putJob(result.job)
      if (result.error) setActionError(result.error)
      if (result.started && isCurrent()) return { job: result.job, draft }
    } catch (error) {
      if (isCurrent())
        setActionError(
          `Job creation was not confirmed: ${messageOf(error)} Check Mining jobs before submitting again.`
        )
    } finally {
      endMutation(ticket)
    }
    return undefined
  }
  const startBatch = async (
    assignments: readonly BatchMineAssignment[],
    isCurrent: (assignment: BatchMineAssignment) => boolean
  ): Promise<BatchMineSaved[] | undefined> => {
    if (
      !assignments.length ||
      new Set(assignments.map(({ request }) => request.computer_id)).size !== assignments.length ||
      new Set(assignments.map(({ draft }) => draft.id)).size !== assignments.length
    )
      return
    const ticket = beginMutation()
    if (!ticket) return
    const csrf = getCsrfToken()
    const sameSession = (): boolean => mutation.current === ticket && csrf === getCsrfToken()
    const saved: BatchMineSaved[] = []
    const errors: string[] = []
    try {
      for (const [index, assignment] of assignments.entries()) {
        if (!sameSession()) return
        const { draft, request } = assignment
        const current = (): boolean => sameSession() && isCurrent(assignment)
        const submit = (): ReturnType<typeof submitMiningJob> =>
          submitMiningJob(scope, { ...request, name: draft.name }, current, csrf)
        try {
          const result = await submit().catch(async (error: unknown) => {
            const delay =
              error instanceof APIError && error.status === 429
                ? controlRetryDelay(error.retryAfter)
                : undefined
            if (delay === undefined || delay > maxControlWait) throw error
            await new Promise<void>((resolve) => window.setTimeout(resolve, delay))
            return submit()
          })
          if (!sameSession()) return
          if (!result) {
            errors.push(`${draft.name}: The review changed before submission.`)
            continue
          }
          putJob(result.job)
          saved.push({ draft, job: result.job })
          if (!result.started) {
            errors.push(
              `${draft.name}: ${result.error ?? `Job #${result.job.id} was saved but the review changed before it could start.`}`
            )
          }
        } catch (error) {
          if (!sameSession()) return
          const rejected =
            error instanceof APIError && [400, 403, 404, 409, 422].includes(error.status)
          errors.push(
            `${draft.name}: ${rejected ? messageOf(error) : `Creation was not confirmed. ${messageOf(error)} Check Mining jobs before submitting again.`}`
          )
          if (!rejected) {
            if (index + 1 < assignments.length) errors.push('Remaining assignments were not sent.')
            break
          }
        }
      }
      if (!sameSession()) return
      setActionError(errors.join('\n'))
      return saved
    } finally {
      endMutation(ticket)
    }
  }
  const control = async (selected: readonly MiningJob[], action: MiningAction): Promise<void> => {
    if (jobError || !commonMiningActions(selected).includes(action)) return
    const ids = [...new Set(selected.map(({ id }) => id))]
    const csrfToken = getCsrfToken()
    if (!csrfToken) {
      setActionError('The authenticated browser session is unavailable. Sign in and try again.')
      return
    }
    const ticket = beginMutation()
    if (!ticket) return
    const current = (): boolean => mutation.current === ticket && csrfToken === getCsrfToken()
    const failures: string[] = []
    const reportFailure = (message: string): void => {
      failures.push(message)
      setActionError(failures.join('\n'))
    }
    let nextWriteAt = 0
    let stopForRateLimit = false
    try {
      for (const id of ids) {
        if (!current()) break
        if (stopForRateLimit) {
          reportFailure(
            `Did not send ${action} for job #${id}: the server is still rate limiting requests.`
          )
          continue
        }
        for (let attempt = 0; attempt < 2; attempt++) {
          const wait = nextWriteAt - Date.now()
          if (wait > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, wait))
          if (!current()) break
          try {
            const updated = await api<MiningJob>(
              `/mining/jobs/${id}/control?${scope}`,
              'POST',
              { action },
              { csrfToken }
            )
            if (updated?.id !== id) throw new Error('The server did not return this job.')
            if (current()) putJob(updated)
          } catch (error) {
            if (!current()) break
            if (error instanceof APIError && error.status === 429) {
              const delay = controlRetryDelay(error.retryAfter)
              if (delay !== undefined && delay <= maxControlWait) {
                nextWriteAt = Date.now() + delay
                if (attempt === 0) continue
              } else stopForRateLimit = true
            }
            reportFailure(`Could not confirm ${action} for job #${id}: ${messageOf(error)}`)
          }
          break
        }
      }
    } finally {
      endMutation(ticket)
    }
  }
  const abandon = async (job: MiningJob, recovery: MiningRecoveryAction): Promise<void> => {
    const ticket = beginMutation()
    if (!ticket) return
    const csrfToken = getCsrfToken()
    const current = (): boolean => mutation.current === ticket && csrfToken === getCsrfToken()
    try {
      if (!csrfToken) throw new Error('The authenticated browser session is unavailable.')
      const { job_token, action_token, sequence } = recovery
      const updated = await api<MiningJob>(
        `/mining/jobs/${job.id}/reconcile?${scope}`,
        'POST',
        {
          job_token,
          action_token,
          sequence,
          abandon: true
        },
        { csrfToken }
      )
      if (current()) putJob(updated)
    } catch (error) {
      if (current())
        setActionError(
          `Could not resolve recovery for job #${job.id}: ${messageOf(error)} Check recovery again before retrying.`
        )
    } finally {
      endMutation(ticket)
    }
  }
  const setDeposit = async (job: MiningJob, point?: MinePoint): Promise<void> => {
    const ticket = beginMutation()
    if (!ticket) return
    const csrfToken = getCsrfToken()
    const current = (): boolean => mutation.current === ticket && csrfToken === getCsrfToken()
    try {
      if (!csrfToken) throw new Error('The authenticated browser session is unavailable.')
      const updated = await api<MiningJob>(
        `/mining/jobs/${job.id}/deposit?${scope}`,
        'POST',
        { deposit_point: point ?? null },
        { csrfToken }
      )
      if (updated?.id !== job.id) throw new Error('The server did not return this job.')
      if (current()) putJob(updated)
    } catch (error) {
      if (current()) setActionError(`Could not update deposit: ${messageOf(error)}`)
    } finally {
      endMutation(ticket)
    }
  }
  return {
    jobs,
    candidates,
    jobError,
    candidateError,
    actionError,
    pending,
    refreshing,
    regions,
    hiddenRegions,
    toggleRegion,
    refresh: (): void => setReload((value) => value + 1),
    deleteJob,
    previewQuarryEntry,
    start,
    startBatch,
    control,
    abandon,
    setDeposit
  }
}
