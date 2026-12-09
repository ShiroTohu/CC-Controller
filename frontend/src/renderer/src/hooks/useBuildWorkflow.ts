import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { buildKey, editBuild, validBuildPoint } from '../lib/buildPlan'
import type { BuildBlock } from '../lib/buildPlan'
import type { MinePoint } from '../lib/mineSelection'
import type { ComputerData } from '../lib/worldState'

export interface BuildJob {
  id: number
  name?: string
  computer_id: number
  status: string
  reason: string
  placed: number
  total: number
}

export function buildJobName(job: BuildJob): string {
  return job.name ?? `Build #${job.id}`
}

export function buildJobFinished(job: BuildJob): boolean {
  return job.status === 'completed' || job.status === 'cancelled'
}

export interface BuildDraft {
  id: string
  name: string
  computerId?: number
  blocks: BuildBlock[]
}

type Draft = BuildDraft & { requestId: string }
type DraftState = {
  drafts: Draft[]
  selectedId: string | null
  selectedBlockKey: string | null
  nextNumber: number
}
const emptyDrafts: DraftState = {
  drafts: [], selectedId: null, selectedBlockKey: null, nextNumber: 1
}
const noMaterials: readonly string[] = []

export interface BuildWorkflow {
  blocks: BuildBlock[]
  drafts: readonly BuildDraft[]
  selectedId: string | null
  selectedDraft?: BuildDraft
  selectedBlock?: BuildBlock
  assignedTurtle?: ComputerData
  jobs: BuildJob[]
  materials: readonly string[]
  error: string
  pending: boolean
  update: (point: MinePoint, type?: string) => void
  createDraft: () => string | null
  selectDraft: (id: string | null, block?: MinePoint) => void
  assignDraft: (id: string, computerId?: number) => boolean
  renameDraft: (id: string, name: string) => void
  renameJob: (id: number, name: string) => Promise<void>
  deleteDraft: (id: string) => void
  deleteJob: (id: number) => Promise<void>
  clear: () => void
  confirm: (onSaved?: (draftId: string, job: BuildJob) => void) => Promise<void>
  control: (job: BuildJob, action: 'resume' | 'pause' | 'cancel') => Promise<void>
}
const newRequestId = (): string => crypto.randomUUID().replaceAll('-', '')

export function useBuildWorkflow(
  context: string, scope: string, turtles: readonly ComputerData[]
): BuildWorkflow {
  const [draftsByScope, setDraftsByScope] = useState(new Map<string, DraftState>())
  const { drafts, selectedId, selectedBlockKey } = draftsByScope.get(context) ?? emptyDrafts
  const [snapshot, setSnapshot] = useState<{
    context: string; jobs: BuildJob[]; materials: string[]; error: string
  }>({ context, jobs: [], materials: [], error: '' })
  const [pending, setPending] = useState(false)
  const [actionError, setActionError] = useState('')
  const current = useRef(context)
  current.current = context
  const refreshVersion = useRef(0)
  const lease = useRef<AbortController | null>(null)
  const busy = useRef(false)
  const draft = drafts.find(({ id }) => id === selectedId)
  const selectedBlock = draft?.blocks.find((block) => buildKey(block) === selectedBlockKey)
  const assignedTurtle = turtles.find(({ id }) => id === draft?.computerId)
  const materials = snapshot.context === context ? snapshot.materials : noMaterials

  const changeDrafts = useCallback((change: (state: DraftState) => DraftState): void => {
    setDraftsByScope((states) => {
      const state = states.get(context) ?? emptyDrafts
      const next = change(state)
      return next === state ? states : new Map(states).set(context, next)
    })
  }, [context])
  const canChange = useCallback(
    (): boolean => !!scope && !busy.current && current.current === context,
    [context, scope]
  )
  const createDraft = (): string | null => {
    if (!canChange()) return null
    const id = crypto.randomUUID()
    const requestId = newRequestId()
    changeDrafts((state) => ({
      drafts: [...state.drafts, { id, name: `Build ${state.nextNumber}`, blocks: [], requestId }],
      selectedId: id, selectedBlockKey: null, nextNumber: state.nextNumber + 1
    }))
    return id
  }
  const selectDraft = (id: string | null, block?: MinePoint): void => {
    if (current.current !== context) return
    changeDrafts((state) => {
      if (id !== null && !state.drafts.some((draft) => draft.id === id)) return state
      return { ...state, selectedId: id, selectedBlockKey: block && id ? buildKey(block) : null }
    })
  }
  const assignDraft = (id: string, computerId?: number): boolean => {
    if (!canChange() || !drafts.some((draft) => draft.id === id) ||
        (computerId !== undefined && !turtles.some((turtle) => turtle.id === computerId)))
      return false
    const requestId = newRequestId()
    changeDrafts((state) => ({
      ...state,
      drafts: state.drafts.map((draft) =>
        draft.id === id && draft.computerId !== computerId
          ? { ...draft, computerId, requestId } : draft
      )
    }))
    return true
  }
  const update = useCallback((point: MinePoint, type?: string): void => {
    if (!selectedId || !canChange() || !validBuildPoint(point) ||
        (type && !materials.includes(type))) return
    const key = buildKey(point)
    const requestId = newRequestId()
    changeDrafts((state) => {
      const draft = state.drafts.find(({ id }) => id === selectedId)
      if (!draft) return state
      const existing = draft.blocks.find((block) => buildKey(block) === key)
      if (existing?.block_type === type || (type && !existing && draft.blocks.length >= 256))
        return state
      return {
        ...state,
        selectedBlockKey: !type && state.selectedId === selectedId && state.selectedBlockKey === key
          ? null : state.selectedBlockKey,
        drafts: state.drafts.map((row) => row === draft
          ? { ...row, blocks: editBuild(row.blocks, point, type), requestId } : row)
      }
    })
  }, [canChange, changeDrafts, materials, selectedId])
  const removeDraft = (id: string, expected?: Draft): void => {
    changeDrafts((state) => {
      const draft = state.drafts.find((row) => row.id === id)
      if (!draft || (expected && expected !== draft)) return state
      const selection = state.selectedId === id
        ? { selectedId: null, selectedBlockKey: null } : {}
      return { ...state, ...selection, drafts: state.drafts.filter((row) => row !== draft) }
    })
  }
  const clear = (): void => {
    if (!draft?.blocks.length || !canChange()) return
    const requestId = newRequestId()
    changeDrafts((state) => ({
      ...state,
      selectedBlockKey: state.selectedId === draft.id ? null : state.selectedBlockKey,
      drafts: state.drafts.map((row) => row.id === draft.id
        ? { ...row, blocks: [], requestId } : row)
    }))
  }
  const renameDraft = (id: string, name: string): void => {
    if (!canChange() || !drafts.some((draft) => draft.id === id))
      throw new Error('This Build draft is unavailable.')
    changeDrafts((state) => ({
      ...state,
      drafts: state.drafts.map((draft) => draft.id === id ? { ...draft, name } : draft)
    }))
  }
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!scope) return
    const version = ++refreshVersion.current
    const isCurrent = (): boolean =>
      version === refreshVersion.current && current.current === context && !signal?.aborted
    try {
      const [jobs, materials] = await Promise.all([
        api<BuildJob[]>(`/building/jobs?${scope}`, 'GET', undefined, undefined, signal),
        api<string[]>(`/building/materials?${scope}`, 'GET', undefined, undefined, signal)
      ])
      if (isCurrent())
        setSnapshot({ context, jobs, materials, error: '' })
    } catch (error) {
      if (isCurrent())
        setSnapshot((state) => ({
          context, jobs: state.context === context ? state.jobs : [],
          materials: state.context === context ? state.materials : [],
          error: error instanceof Error ? error.message : 'Could not load Build jobs'
        }))
    }
  }, [context, scope])
  useLayoutEffect(() => {
    const controller = new AbortController()
    lease.current = controller
    busy.current = false
    setPending(false)
    setActionError('')
    return () => { controller.abort() }
  }, [context, scope])
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async (): Promise<void> => {
      await refresh(controller.signal)
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 2000)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [refresh])
  const run = async (action: (signal: AbortSignal) => Promise<void>): Promise<void> => {
    if (!canChange() || !lease.current || lease.current.signal.aborted) return
    const controller = lease.current
    busy.current = true
    setPending(true)
    setActionError('')
    try {
      await action(controller.signal)
      await refresh(controller.signal)
    } catch (error) {
      if (!controller.signal.aborted && current.current === context)
        setActionError(error instanceof Error ? error.message : 'Build request failed')
    } finally {
      if (!controller.signal.aborted && current.current === context) {
        busy.current = false
        setPending(false)
      }
    }
  }
  return {
    blocks: draft?.blocks ?? [], drafts, selectedId, selectedDraft: draft, selectedBlock,
    assignedTurtle,
    jobs: snapshot.context === context ? snapshot.jobs : [],
    materials,
    error: actionError || (snapshot.context === context ? snapshot.error : ''),
    pending, update, createDraft, selectDraft, assignDraft, renameDraft, clear,
    renameJob: async (id, name): Promise<void> => {
      const signal = lease.current?.signal
      if (current.current !== context || !signal || signal.aborted) throw new Error('The world changed.')
      await api(`/building/jobs/${id}?${scope}`, 'PATCH', { name }, undefined, signal)
      await refresh(signal)
    },
    deleteDraft: (id): void => {
      if (!canChange()) throw new Error('This Build draft is unavailable.')
      removeDraft(id)
    },
    deleteJob: async (id): Promise<void> => {
      const signal = lease.current?.signal
      if (!canChange() || !signal || signal.aborted) throw new Error('Wait for the current Build request.')
      await api(`/building/jobs/${id}?${scope}`, 'DELETE', undefined, undefined, signal)
      signal.throwIfAborted()
      refreshVersion.current++
      setSnapshot((state) => state.context === context
        ? { ...state, jobs: state.jobs.filter((job) => job.id !== id) } : state)
    },
    confirm: async (onSaved): Promise<void> => {
      if (!assignedTurtle || !draft?.blocks.length) return
      const { id, x, y, z } = assignedTurtle
      await run(async (signal) => {
        const job = await api<BuildJob>(`/building/jobs?${scope}`, 'POST', {
          computer_id: id, expected_home: { x, y, z },
          request_id: draft.requestId, blocks: draft.blocks, name: draft.name
        }, undefined, signal)
        if (signal.aborted || current.current !== context) return
        onSaved?.(draft.id, job)
        removeDraft(draft.id, draft)
      })
    },
    control: (job: BuildJob, action: 'resume' | 'pause' | 'cancel'): Promise<void> =>
      run(async (signal) => {
        await api(`/building/jobs/${job.id}/control?${scope}`, 'POST', { action }, undefined, signal)
      })
  }
}
