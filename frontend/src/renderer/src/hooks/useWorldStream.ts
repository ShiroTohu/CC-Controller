import { startTransition, useEffect, useReducer, useState } from 'react'
import { initialWorld, worldBatchReducer } from '../lib/worldState'
import type { WorldEvent } from '../lib/worldState'

export type StreamStatus = 'connecting' | 'syncing' | 'live' | 'reconnecting'

export function useWorldStream(worldId: number, dimension: string) {
  const [world, dispatch] = useReducer(worldBatchReducer, initialWorld)
  const [status, setStatus] = useState<StreamStatus>('connecting')

  useEffect(() => {
    dispatch([{ message: 'reset', data: {} }])
    let stopped = false
    let socket: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    let pending: WorldEvent[] = []
    let batchTimer: ReturnType<typeof setTimeout> | undefined
    const clearBatch = () => {
      if (batchTimer) clearTimeout(batchTimer)
      batchTimer = undefined
      pending = []
    }
    const flush = () => {
      batchTimer = undefined
      if (pending.length && !stopped) dispatch(pending)
      pending = []
    }

    const connect = () => {
      let accepting = true
      const url =
        window.location.protocol === 'file:'
          ? 'ws://localhost:8000/client/ws'
          : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/client/ws`
      socket = new WebSocket(
        url + `?world_id=${worldId}&dimension=${encodeURIComponent(dimension)}&progressive=true`
      )
      socket.onopen = () => {
        if (!stopped) setStatus('syncing')
      }
      socket.onmessage = (message) => {
        if (stopped || !accepting) return
        try {
          const event = JSON.parse(message.data)
          if (!event || typeof event.data !== 'object') return
          if (event.message === 'devices') {
            if (!Array.isArray(event.data.computers) || !Array.isArray(event.data.logs)) return
            clearBatch()
            dispatch([event])
            return
          }
          if (event.message === 'snapshot') {
            if (
              !Array.isArray(event.data.computers) ||
              !Array.isArray(event.data.blocks) ||
              !Array.isArray(event.data.logs)
            )
              return
            attempts = 0
            clearBatch() // A snapshot supersedes all older queued observations.
            // Let account/skin and explorer updates paint ahead of terrain work.
            startTransition(() => {
              dispatch([event])
              setStatus('live')
            })
            return
          }
          if (['computer', 'block', 'log'].includes(event.message)) {
            pending.push(event)
            // Never retain an unbounded backlog if a hidden/overloaded tab falls behind.
            if (pending.length > 4096) {
              accepting = false
              clearBatch()
              socket?.close(4000, 'Resync after live update backlog')
              return
            }
            if (!batchTimer) batchTimer = setTimeout(flush, 100)
          }
        } catch (error) {
          console.error('Invalid world stream event', error)
        }
      }
      socket.onclose = (event) => {
        accepting = false
        if (stopped) return
        clearBatch()
        if ([4003, 4401, 4403].includes(event.code)) dispatch([{ message: 'reset', data: {} }])
        if (event.code === 4401) {
          window.dispatchEvent(new Event('cc-auth-expired'))
          return
        }
        if (event.code === 4003) window.dispatchEvent(new Event('cc-auth-refresh'))
        setStatus('reconnecting')
        retry = setTimeout(connect, Math.min(1000 * 2 ** attempts++, 15000))
      }
      socket.onerror = () => socket?.close()
    }

    connect()
    return () => {
      stopped = true
      clearBatch()
      if (retry) clearTimeout(retry)
      socket?.close()
    }
  }, [worldId, dimension])

  return { ...world, status }
}
