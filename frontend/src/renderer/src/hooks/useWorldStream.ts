import { useEffect, useReducer, useState } from 'react'
import { initialWorld, worldReducer } from '../lib/worldState'

export type StreamStatus = 'connecting' | 'syncing' | 'live' | 'reconnecting'

export function useWorldStream(worldId: number, dimension: string) {
  const [world, dispatch] = useReducer(worldReducer, initialWorld)
  const [status, setStatus] = useState<StreamStatus>('connecting')

  useEffect(() => {
    dispatch({ message: 'reset', data: {} })
    let stopped = false
    let socket: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempts = 0

    const connect = () => {
      const url =
        window.location.protocol === 'file:'
          ? 'ws://localhost:8000/client/ws'
          : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/client/ws`
      socket = new WebSocket(
        url + `?world_id=${worldId}&dimension=${encodeURIComponent(dimension)}`
      )
      socket.onopen = () => {
        if (!stopped) setStatus('syncing')
      }
      socket.onmessage = (message) => {
        if (stopped) return
        try {
          const event = JSON.parse(message.data)
          if (!event || typeof event.data !== 'object') return
          if (event.message === 'snapshot') {
            if (
              !Array.isArray(event.data.computers) ||
              !Array.isArray(event.data.blocks) ||
              !Array.isArray(event.data.logs)
            )
              return
            attempts = 0
            setStatus('live')
          }
          if (['snapshot', 'computer', 'block', 'log'].includes(event.message)) dispatch(event)
        } catch (error) {
          console.error('Invalid world stream event', error)
        }
      }
      socket.onclose = (event) => {
        if (stopped) return
        if ([4003, 4401, 4403].includes(event.code)) dispatch({ message: 'reset', data: {} })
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
      if (retry) clearTimeout(retry)
      socket?.close()
    }
  }, [worldId, dimension])

  return { ...world, status }
}
