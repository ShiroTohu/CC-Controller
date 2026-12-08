import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { editBuild } from '../lib/buildPlan'
import type { BuildBlock } from '../lib/buildPlan'
import type { MinePoint } from '../lib/mineSelection'
import type { ComputerData } from '../lib/worldState'

export interface BuildJob {
  id: number
  computer_id: number
  status: string
  reason: string
  placed: number
  total: number
}

type Draft = { blocks: BuildBlock[]; requestId: string }
export interface BuildWorkflow {
  blocks: BuildBlock[]
  draftTurtleIds: number[]
  jobs: BuildJob[]
  materials: string[]
  error: string
  pending: boolean
  update: (point: MinePoint, type?: string) => void
  createDraft: () => void
  clear: () => void
  confirm: () => Promise<void>
  control: (job: BuildJob, action: 'resume' | 'pause' | 'cancel') => Promise<void>
}
const newDraft = (blocks: BuildBlock[] = []): Draft => ({
  blocks, requestId: crypto.randomUUID().replaceAll('-', '')
})

export function useBuildWorkflow(
  context: string, scope: string, turtle?: ComputerData
): BuildWorkflow {
  const [drafts, setDrafts] = useState<{ context: string; byId: Record<number, Draft> }>({
    context, byId: {}
  })
  const [snapshot, setSnapshot] = useState<{
    context: string; jobs: BuildJob[]; materials: string[]; error: string
  }>({ context, jobs: [], materials: [], error: '' })
  const [pending, setPending] = useState(false)
  const [actionError, setActionError] = useState('')
  const current = useRef(context)
  current.current = context
  const lease = useRef<AbortController | null>(null)
  const busy = useRef(false)
  const draft = turtle && drafts.context === context ? drafts.byId[turtle.id] : undefined
  const createDraft = (): void => {
    if (!turtle || busy.current || current.current !== context) return
    setDrafts((state) => {
      const byId = state.context === context ? state.byId : {}
      return byId[turtle.id] ? state : { context, byId: { ...byId, [turtle.id]: newDraft() } }
    })
  }
  const update = useCallback((point: MinePoint, type?: string) => {
    if (!turtle || busy.current || current.current !== context) return
    setDrafts((state) => {
      const byId = state.context === context ? state.byId : {}
      return { context, byId: { ...byId,
        [turtle.id]: newDraft(editBuild(byId[turtle.id]?.blocks ?? [], point, type)) } }
    })
  }, [context, turtle])
  const removeDraft = (id: number, expected?: Draft): void => {
    setDrafts((state) => {
      if (state.context !== context || (expected && state.byId[id] !== expected)) return state
      const byId = { ...state.byId }
      delete byId[id]
      return { context, byId }
    })
  }
  const clear = (): void => {
    if (!turtle || busy.current || current.current !== context) return
    removeDraft(turtle.id)
  }
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!scope) return
    try {
      const [jobs, materials] = await Promise.all([
        api<BuildJob[]>(`/building/jobs?${scope}`, 'GET', undefined, undefined, signal),
        api<string[]>(`/building/materials?${scope}`, 'GET', undefined, undefined, signal)
      ])
      if (current.current === context && !signal?.aborted)
        setSnapshot({ context, jobs, materials, error: '' })
    } catch (error) {
      if (current.current === context && !signal?.aborted)
        setSnapshot((state) => ({
          context, jobs: state.context === context ? state.jobs : [],
          materials: state.context === context ? state.materials : [],
          error: error instanceof Error ? error.message : 'Could not load Build jobs'
        }))
    }
  }, [context, scope])
  useLayoutEffect(() => {
    lease.current?.abort()
    lease.current = new AbortController()
    busy.current = false
    setPending(false)
    setActionError('')
    return () => { lease.current?.abort() }
  }, [context])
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
    if (busy.current || !lease.current || current.current !== context) return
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
    blocks: draft?.blocks ?? [],
    draftTurtleIds: drafts.context === context ? Object.keys(drafts.byId).map(Number) : [],
    jobs: snapshot.context === context ? snapshot.jobs : [],
    materials: snapshot.context === context ? snapshot.materials : [],
    error: actionError || (snapshot.context === context ? snapshot.error : ''),
    pending, update, createDraft, clear,
    confirm: (): Promise<void> => run(async (signal) => {
      if (!turtle || !draft?.blocks.length) return
      await api(`/building/jobs?${scope}`, 'POST', {
        computer_id: turtle.id, expected_home: { x: turtle.x, y: turtle.y, z: turtle.z },
        request_id: draft.requestId, blocks: draft.blocks
      }, undefined, signal)
      if (signal.aborted || current.current !== context) return
      removeDraft(turtle.id, draft)
    }),
    control: (job: BuildJob, action: 'resume' | 'pause' | 'cancel'): Promise<void> =>
      run(async (signal) => {
        await api(`/building/jobs/${job.id}/control?${scope}`, 'POST', { action }, undefined, signal)
      })
  }
}
