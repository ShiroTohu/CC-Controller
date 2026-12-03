import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import type { MinePoint, MineSelection } from '../lib/mineSelection'
import type { QuarryPlan } from '../lib/miningArea'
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

export type MiningDraftForReview =
  | { kind: 'mine'; selection: MineSelection; previewOpen: boolean }
  | { kind: 'quarry'; plan: QuarryPlan }

export type MiningConfirmation = {
  computer_id: number
  expected_home: MinePoint
} & (
  | { kind: 'mine'; selection: MineSelection; confirmed_access?: AccessCorridor }
  | { kind: 'quarry'; plan: QuarryPlan }
)

const pollInterval = 3000

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'The request could not be completed.'
}

export function useMiningJobs(
  scope: string,
  open: boolean
): {
  jobs: MiningJob[] | null
  candidates: MiningCandidate[] | null
  jobError: string
  candidateError: string
  actionError: string
  pending: boolean
  refreshing: boolean
  refresh: () => void
  start: (confirmation: MiningConfirmation) => Promise<void>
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
  const mutating = useRef(false)
  const requestVersion = useRef(0)

  useEffect(() => {
    if (!open || pending) return
    let active = true
    let timer: number
    const load = async (): Promise<void> => {
      const version = ++requestVersion.current
      setRefreshing(true)
      const [jobResult, candidateResult] = await Promise.allSettled([
        api<MiningJob[]>(`/mining/jobs?${scope}`),
        api<MiningCandidate[]>(`/mining/turtles?${scope}`)
      ])
      if (!active || version !== requestVersion.current) return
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
  }, [open, pending, reload, scope])

  const putJob = (job: MiningJob): void => {
    setJobs((current) => [job, ...(current ?? []).filter((row) => row.id !== job.id)])
  }
  const sendControl = (id: number, action: MiningAction): Promise<MiningJob> =>
    api<MiningJob>(`/mining/jobs/${id}/control?${scope}`, 'POST', { action })

  const beginMutation = (): boolean => {
    if (mutating.current) return false
    mutating.current = true
    requestVersion.current++
    setPending(true)
    setRefreshing(false)
    setActionError('')
    return true
  }
  const endMutation = (): void => {
    mutating.current = false
    setPending(false)
    setReload((value) => value + 1)
  }
  const start = async ({ kind, ...confirmation }: MiningConfirmation): Promise<void> => {
    if (!beginMutation()) return
    try {
      const path = kind === 'quarry' ? '/mining/quarry/jobs' : '/mining/jobs'
      const saved = await api<MiningJob>(`${path}?${scope}`, 'POST', confirmation)
      putJob(saved)
      try {
        putJob(await sendControl(saved.id, 'resume'))
      } catch (error) {
        setActionError(
          `Job #${saved.id} was saved, but starting it was not confirmed: ${messageOf(error)} Check its latest status before using Resume.`
        )
      }
    } catch (error) {
      setActionError(
        `Job creation was not confirmed: ${messageOf(error)} Check Mining jobs before submitting again.`
      )
    } finally {
      endMutation()
    }
  }
  const control = async (job: MiningJob, action: MiningAction): Promise<void> => {
    if (!beginMutation()) return
    try {
      putJob(await sendControl(job.id, action))
    } catch (error) {
      setActionError(`Could not confirm ${action} for job #${job.id}: ${messageOf(error)}`)
    } finally {
      endMutation()
    }
  }
  const abandon = async (job: MiningJob, recovery: MiningRecoveryAction): Promise<void> => {
    if (!beginMutation()) return
    try {
      const { job_token, action_token, sequence } = recovery
      const updated = await api<MiningJob>(`/mining/jobs/${job.id}/reconcile?${scope}`, 'POST', {
        job_token,
        action_token,
        sequence,
        abandon: true
      })
      putJob(updated)
    } catch (error) {
      setActionError(
        `Could not resolve recovery for job #${job.id}: ${messageOf(error)} Check recovery again before retrying.`
      )
    } finally {
      endMutation()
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
    start,
    control,
    abandon
  }
}
