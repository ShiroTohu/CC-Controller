import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, getCsrfToken } from '../lib/api.ts'
import type { MinePoint } from '../lib/mineSelection'
import type {
  ChunkQuarryPlan,
  ExactQuarryPlan,
  MiningDraftRevision,
  MiningJobSelection,
  QuarryPlan
} from '../lib/miningArea'
import type { AccessCorridor } from '../lib/miningAccess'

export interface MiningCandidate {
  computer_id: number
  ready: boolean
  reason: string | null
}

export interface MiningJob {
  id: number
  kind?: 'mine' | 'quarry'
  computer_id: number
  status: string
  reason: string
  home: MinePoint
  total: number
  mined: number
  skipped: number
}

export type MiningAction = 'pause' | 'resume' | 'cancel'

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
  | { kind: 'mine'; selection: MiningJobSelection; previewOpen: boolean }
  | { kind: 'quarry'; plan: ChunkQuarryPlan }
  | { kind: 'quarry'; plan: ExactQuarryPlan; draft: MiningDraftRevision; previewOpen: boolean }
)

export type MiningConfirmation = {
  computer_id: number
  expected_home: MinePoint
} & (
  | { kind: 'mine'; selection: MiningJobSelection; confirmed_access?: AccessCorridor }
  | { kind: 'quarry'; plan: QuarryPlan }
)

export interface MiningConfirmed {
  job: MiningJob
  draft?: MiningDraftRevision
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'The request could not be completed.'
}

/** Only the two confirmation requests share the original, explicitly bound session token. */
export async function submitMiningJob(
  scope: string,
  { kind, ...confirmation }: MiningConfirmation,
  isCurrent: () => boolean,
  csrfToken = getCsrfToken()
): Promise<{ job: MiningJob; started: boolean; error?: string } | undefined> {
  if (!isCurrent()) return
  if (!csrfToken || csrfToken !== getCsrfToken())
    throw new Error('The authenticated browser session is unavailable. Sign in and review again.')
  const session = { csrfToken }
  const path = kind === 'quarry' ? '/mining/quarry/jobs' : '/mining/jobs'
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
  open: boolean,
  accountId?: number
): {
  jobs: MiningJob[] | null
  candidates: MiningCandidate[] | null
  jobError: string
  candidateError: string
  actionError: string
  pending: boolean
  refreshing: boolean
  refresh: () => void
  previewQuarryEntry: (
    review: Extract<MiningConfirmation, { kind: 'quarry' }>,
    isCurrent: () => boolean
  ) => Promise<QuarryEntry | undefined>
  start: (
    confirmation: MiningConfirmation,
    review?: MiningReviewOperation
  ) => Promise<MiningConfirmed | undefined>
  control: (job: MiningJob, action: MiningAction) => Promise<void>
  abandon: (job: MiningJob, recovery: MiningRecoveryAction) => Promise<void>
} {
  const [jobs, setJobs] = useState<MiningJob[] | null>(null)
  const [candidates, setCandidates] = useState<MiningCandidate[] | null>(null)
  const [jobError, setJobError] = useState('')
  const [candidateError, setCandidateError] = useState('')
  const [actionError, setActionError] = useState('')
  const [pending, setPending] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [reload, setReload] = useState(0)
  const contextKey = `${window.location.origin}:${accountId ?? ''}:${scope}`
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
    if (!open || pending || context.current?.key !== contextKey) return
    const origin = context.current
    let active = true
    let timer: number
    const load = async (): Promise<void> => {
      if (context.current !== origin || origin.csrf !== getCsrfToken()) return
      const version = ++requestVersion.current
      setRefreshing(true)
      const [jobResult, candidateResult] = await Promise.allSettled([
        api<MiningJob[]>(`/mining/jobs?${scope}`),
        api<MiningCandidate[]>(`/mining/turtles?${scope}`)
      ])
      if (
        !active ||
        context.current !== origin ||
        version !== requestVersion.current ||
        origin.csrf !== getCsrfToken()
      )
        return
      if (jobResult.status === 'fulfilled') {
        setJobs(jobResult.value)
        setJobError('')
      } else setJobError(messageOf(jobResult.reason))
      if (candidateResult.status === 'fulfilled') {
        setCandidates(candidateResult.value)
        setCandidateError('')
      } else setCandidateError(messageOf(candidateResult.reason))
      setRefreshing(false)
      timer = window.setTimeout(() => void load(), pollInterval)
    }
    void load()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [contextKey, open, pending, reload, scope])

  const putJob = (job: MiningJob): void => {
    setJobs((current) => [job, ...(current ?? []).filter((row) => row.id !== job.id)])
  }
  const sendControl = (id: number, action: MiningAction): Promise<MiningJob> =>
    api<MiningJob>(`/mining/jobs/${id}/control?${scope}`, 'POST', { action })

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
  const start = async (
    confirmation: MiningConfirmation,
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
  const control = async (job: MiningJob, action: MiningAction): Promise<void> => {
    const ticket = beginMutation()
    if (!ticket) return
    const csrf = getCsrfToken()
    const current = (): boolean => mutation.current === ticket && csrf === getCsrfToken()
    try {
      const updated = await sendControl(job.id, action)
      if (current()) putJob(updated)
    } catch (error) {
      if (current())
        setActionError(`Could not confirm ${action} for job #${job.id}: ${messageOf(error)}`)
    } finally {
      endMutation(ticket)
    }
  }
  const abandon = async (job: MiningJob, recovery: MiningRecoveryAction): Promise<void> => {
    const ticket = beginMutation()
    if (!ticket) return
    const csrf = getCsrfToken()
    const current = (): boolean => mutation.current === ticket && csrf === getCsrfToken()
    try {
      const { job_token, action_token, sequence } = recovery
      const updated = await api<MiningJob>(`/mining/jobs/${job.id}/reconcile?${scope}`, 'POST', {
        job_token,
        action_token,
        sequence,
        abandon: true
      })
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
  return {
    jobs,
    candidates,
    jobError,
    candidateError,
    actionError,
    pending,
    refreshing,
    refresh: (): void => setReload((value) => value + 1),
    previewQuarryEntry,
    start,
    control,
    abandon
  }
}
