import { startTransition, useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { initialWorld, worldBatchReducer } from '../lib/worldState'
import type { WorldEvent, WorldState } from '../lib/worldState'
import { worldSocketURL } from '../lib/apiServer'
import { terrainChunks } from '../lib/terrainChunks'
import type { Section } from '../lib/terrainChunks'
import type { BlockData } from '../components/BlockData'

export type StreamStatus = 'connecting' | 'syncing' | 'live' | 'reconnecting'

export function useWorldStream(
  worldId: number,
  dimension: string,
  section: Section | null = null
): WorldState & {
  status: StreamStatus
  terrainAnchor: Section | null
  refreshBlock: (point: Section) => void
} {
  const [world, dispatch] = useReducer(worldBatchReducer, initialWorld)
  const [status, setStatus] = useState<StreamStatus>('connecting')
  const [terrainBlocks, setTerrainBlocks] = useState<BlockData[] | null>(null)
  const [terrainAnchor, setTerrainAnchor] = useState<Section | null>(null)
  const center = useRef<Section | null>(null)
  const moveWatch = useRef<(() => void) | null>(null)
  const refresh = useRef<{
    worldId: number
    dimension: string
    request: (point: Section) => void
  } | null>(null)
  const refreshBlock = useCallback(
    (point: Section) => {
      const current = refresh.current
      if (current?.worldId === worldId && current.dimension === dimension) current.request(point)
    },
    [worldId, dimension]
  )

  useEffect(() => {
    center.current = section
    moveWatch.current?.()
  }, [section])

  useEffect(() => {
    dispatch([{ message: 'reset', data: {} }])
    setTerrainBlocks(null)
    setTerrainAnchor(null)
    let stopped = false
    let socket: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    let chunked = false
    const scope = new URLSearchParams({ world_id: String(worldId), dimension }).toString()
    const terrain = terrainChunks(scope, (blocks) => {
      if (!stopped) startTransition(() => setTerrainBlocks(blocks))
    })
    refresh.current = {
      worldId,
      dimension,
      request(point) {
        if (chunked) terrain.refreshAt(point)
      }
    }
    moveWatch.current = () => {
      if (chunked) terrain.watch(center.current, socket)
    }
    let pending: WorldEvent[] = []
    let batchTimer: ReturnType<typeof setTimeout> | undefined
    const clearBatch = (): void => {
      if (batchTimer) clearTimeout(batchTimer)
      batchTimer = undefined
      pending = []
    }
    const flush = (): void => {
      batchTimer = undefined
      if (pending.length && !stopped) dispatch(pending)
      pending = []
    }

    const connect = (): void => {
      let accepting = true
      const url = worldSocketURL()
      socket = new WebSocket(`${url}?${scope}&progressive=true&terrain=true`)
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
            if (event.data.terrain === true) {
              chunked = true
              attempts = 0
              setTerrainAnchor(event.data.anchor)
              setTerrainBlocks((blocks) => blocks ?? [])
              setStatus('live')
              terrain.watch(center.current, socket)
            }
            return
          }
          if (event.message === 'terrain' && chunked) {
            if (Array.isArray(event.data.chunks)) terrain.change(event.data)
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
        terrain.disconnect()
        chunked = false
        if ([4003, 4401, 4403].includes(event.code)) {
          terrain.clear()
          setTerrainBlocks(null)
          setTerrainAnchor(null)
          dispatch([{ message: 'reset', data: {} }])
        }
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
      moveWatch.current = null
      refresh.current = null
      terrain.clear()
      clearBatch()
      if (retry) clearTimeout(retry)
      socket?.close()
    }
  }, [worldId, dimension])

  return {
    ...world,
    blocks: terrainBlocks ?? world.blocks,
    ready: world.ready || terrainBlocks !== null,
    status,
    terrainAnchor,
    refreshBlock
  }
}
