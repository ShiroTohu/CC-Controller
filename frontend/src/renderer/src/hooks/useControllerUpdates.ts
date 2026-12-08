import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { APIError, api, getCsrfToken } from '../lib/api'
import { controllerOrigin } from '../lib/apiServer'
import type { ComputerData } from '../lib/worldState'

type UpdateScope = {
  ownerId?: number
  live: boolean
  worldId: number
  dimension: string
}

type UpdateResult = {
  computer_id: number
  status: 'accepted' | 'already_running' | 'error'
  detail?: string | null
  retry_after?: number | null
}

type UpdateStatus = {
  busy: boolean
  error: string
  accepted: boolean
  ids: number[]
}

const updating = new Set<string>()
const batchSize = 50

export function hasControllerUpdate(device: ComputerData): boolean {
  return (device.type === 'turtle' || device.type === 'gps') && !!device.update_available
}

export function controllerUpdateBlocker(device: ComputerData, { live, ownerId }: UpdateScope): string {
  if (ownerId === undefined || device.owner_id !== ownerId)
    return 'Only device owners can install updates'
  if (!device.update_control) return 'Update this device manually once to enable website updates'
  if (!live || !device.online || device.program_status !== 'idle')
    return 'Pause the device and wait for it to be online and idle'
  if (updating.has(`${controllerOrigin()}:${device.id}`)) return 'An update request is already pending'
  return ''
}

export function useControllerUpdates(scope: UpdateScope): {
  result: UpdateStatus | undefined
  update: (computers: readonly ComputerData[]) => Promise<void>
} {
  const { ownerId, worldId, dimension } = scope
  const controller = controllerOrigin()
  const context = useMemo(() => ({ controller, ownerId, worldId, dimension }),
    [controller, ownerId, worldId, dimension])
  const current = useRef<typeof context | null>(null)
  useLayoutEffect(() => {
    current.current = context
    return () => { current.current = null }
  }, [context])
  const sending = useRef<typeof context | null>(null)
  const [state, setState] = useState<UpdateStatus & { context: typeof context }>()
  const result = state?.context === context ? state : undefined

  const update = async (computers: readonly ComputerData[]): Promise<void> => {
    if (current.current !== context || sending.current === context) return
    const targets = computers.filter(hasControllerUpdate)
    // An acknowledgement is tracked for reconnect handling, but has no message.
    const results = new Map<number, string | null>()
    const ids = targets.flatMap((device) => {
      const blocked = controllerUpdateBlocker(device, scope)
      if (!blocked) return [device.id]
      results.set(device.id, blocked)
      return []
    })
    if (!ids.length) return
    const csrfToken = getCsrfToken()
    const isCurrent = (): boolean =>
      current.current === context && getCsrfToken() === csrfToken && controllerOrigin() === controller
    const query = new URLSearchParams({ world_id: String(worldId), dimension })
    for (const id of ids) updating.add(`${controller}:${id}`)
    sending.current = context
    setState({ context, busy: true, error: '', accepted: false, ids })
    try {
      for (let start = 0; start < ids.length; start += batchSize) {
        if (!isCurrent()) return
        const batch = ids.slice(start, start + batchSize)
        try {
          const outcomes = batch.length === 1
            ? [await api<UpdateResult>(`/computers/${batch[0]}/update?${query}`, 'POST',
              undefined, { csrfToken })]
            : (await api<{ results: UpdateResult[] }>(`/computers/update-batch?${query}`, 'POST',
              { computer_ids: batch }, { csrfToken })).results
          for (const id of batch) {
            const outcome = outcomes.find(({ computer_id }) => computer_id === id)
            if (outcome?.status === 'accepted' || outcome?.status === 'already_running') {
              results.set(id, null)
            } else {
              const detail = outcome?.detail ?? 'Update unconfirmed; check the device before retrying'
              results.set(id, outcome?.retry_after ? `${detail}; retry in ${outcome.retry_after}s` : detail)
            }
          }
        } catch (error) {
          const detail = error instanceof Error ? error.message : 'Update unconfirmed; check the device before retrying'
          const message = error instanceof APIError && error.retryAfter
            ? `${detail}; retry in ${error.retryAfter}s` : detail
          for (const id of batch) results.set(id, message)
        }
      }
    } finally {
      for (const id of ids) updating.delete(`${controller}:${id}`)
      if (sending.current === context) sending.current = null
      if (current.current === context) {
        const error = targets
          .flatMap(({ id }) => {
            const detail = results.get(id)
            return detail === null ? [] : [`#${id}: ${detail ?? 'Update not requested'}`]
          })
          .join(' · ')
        setState({ context, busy: false, ids, accepted: !error, error })
      }
    }
  }

  return { result, update }
}
