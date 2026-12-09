import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ExplorationRegion } from '../lib/explorationRegion'
import type { PathfindingSurveyMode } from './useSharedPathfindingJobs'

export type ExplorationRegionChange = {
  region?: ExplorationRegion | null
  survey_mode?: PathfindingSurveyMode
}

export type ExplorationRegionUpdate = {
  change: ExplorationRegionChange
  error?: string
}

const emptyUpdates: ReadonlyMap<number, ExplorationRegionUpdate> = new Map()
// The Pathfinding write endpoint replenishes one request per second.
const editDelay = 1000

/** Coalesce each job's latest edits and serialize the writes within a world scope. */
export function useExplorationRegionUpdates(
  scope: string,
  canSend: (id: number) => boolean,
  send: (id: number, change: ExplorationRegionChange) => Promise<unknown>
): {
  updates: ReadonlyMap<number, ExplorationRegionUpdate>
  queue: (id: number, change: ExplorationRegionChange) => void
  discard: (id: number) => void
} {
  const [state, setState] = useState({ scope, updates: emptyUpdates })
  const [writing, setWriting] = useState<{ scope: string } | null>(null)
  const updates = state.scope === scope ? state.updates : emptyUpdates
  if (state.scope !== scope) setState({ scope, updates: emptyUpdates })

  const queue = useCallback((id: number, change: ExplorationRegionChange) => {
    setState((current) => {
      if (current.scope !== scope) return current
      const updates = new Map(current.updates)
      updates.set(id, { change: { ...updates.get(id)?.change, ...change } })
      return { scope, updates }
    })
  }, [scope])

  const discard = useCallback((id: number) => {
    setState((current) => {
      if (current.scope !== scope || !current.updates.has(id)) return current
      const updates = new Map(current.updates)
      updates.delete(id)
      return { scope, updates }
    })
  }, [scope])

  const latestCanSend = useRef(canSend)
  useLayoutEffect(() => { latestCanSend.current = canSend }, [canSend])
  const next = writing?.scope === scope
    ? undefined
    : [...updates].find(([id, update]) => !update.error && canSend(id))
  const id = next?.[0]
  const update = next?.[1]
  useEffect(() => {
    if (id === undefined || !update) return
    const timer = setTimeout(() => {
      if (!latestCanSend.current(id)) return
      const request = { scope }
      setWriting(request)
      void (async () => {
        let error: string | undefined
        try { await send(id, update.change) }
        catch (failure) {
          error = failure instanceof Error ? failure.message : 'Could not update the Pathfinding region.'
        }
        setState((current) => {
          // A newer edit must survive the response to an older write.
          if (current.scope !== scope || current.updates.get(id) !== update) return current
          const updates = new Map(current.updates)
          if (error) updates.set(id, { ...update, error })
          else updates.delete(id)
          return { scope, updates }
        })
        setWriting((current) => current === request ? null : current)
      })()
    }, editDelay)
    return () => clearTimeout(timer)
  }, [id, scope, send, update])

  return { updates, queue, discard }
}
