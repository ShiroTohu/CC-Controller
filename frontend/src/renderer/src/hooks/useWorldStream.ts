import { startTransition, useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { initialWorld, worldBatchReducer } from '../lib/worldState'
import type { WorldEvent, WorldState } from '../lib/worldState'
import { worldSocketURL } from '../lib/apiServer'
import { terrainChunks } from '../lib/terrainChunks'
import type { Section, TerrainDiscovery } from '../lib/terrainChunks'
import { blockIndex } from '../lib/blockStore'
import type { BlockIndex, BlockSource } from '../lib/blockStore'
import { browserTerrainCache } from '../lib/terrainCache'

export type StreamStatus = 'connecting' | 'syncing' | 'live' | 'reconnecting'

export function useWorldStream(
  worldId: number,
  dimension: string,
  section: Section | null = null,
  cacheScope?: string
): Omit<WorldState, 'blocks'> & {
  blocks: BlockSource
  status: StreamStatus
  terrainAnchor: Section | null
  terrainDiscovery: TerrainDiscovery
  visibilityEpoch: number
  refreshBlock: (point: Section) => void
} {
  const [world, dispatch] = useReducer(worldBatchReducer, initialWorld)
  const [status, setStatus] = useState<StreamStatus>('connecting')
  const [terrainBlocks, setTerrainBlocks] = useState<BlockIndex | null>(null)
  const [terrainAnchor, setTerrainAnchor] = useState<Section | null>(null)
  const [terrainDiscovery, setTerrainDiscovery] = useState<TerrainDiscovery>('discovering')
  const [visibilityEpoch, advanceVisibility] = useReducer((epoch: number) => epoch + 1, 0)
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
    setTerrainDiscovery('discovering')
    let stopped = false
    let socket: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    let chunked = false
    let invalidateAuthorization: ((code: number) => void) | undefined
    const scope = new URLSearchParams({ world_id: String(worldId), dimension }).toString()
    const terrain = terrainChunks(
      scope,
      (blocks) => {
        if (!stopped) startTransition(() => setTerrainBlocks(blocks))
      },
      {
        discovery(stage) {
          if (!stopped) startTransition(() => setTerrainDiscovery(stage))
        },
        authorizationLost(status) {
          invalidateAuthorization?.(status === 401 ? 4401 : 4003)
        }
      },
      cacheScope && typeof indexedDB !== 'undefined' ? browserTerrainCache(cacheScope) : undefined
    )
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
    let batchFrame: number | undefined
    const clearBatch = (): void => {
      if (batchTimer !== undefined) clearTimeout(batchTimer)
      if (batchFrame !== undefined) cancelAnimationFrame(batchFrame)
      batchTimer = undefined
      batchFrame = undefined
      pending = []
    }
    const flush = (): void => {
      const batch = pending
      clearBatch()
      if (batch.length && !stopped) dispatch(batch)
    }

    const resetVisibility = (): void => {
      terrain.clear()
      clearBatch()
      // Remove the old scope before any queued render or socket reconnect.
      flushSync(() => {
        advanceVisibility()
        setTerrainBlocks(null)
        setTerrainAnchor(null)
        setTerrainDiscovery('discovering')
        setStatus('reconnecting')
        dispatch([{ message: 'reset', data: {} }])
      })
    }

    const connect = (): void => {
      let accepting = true
      let authorizationClose: number | undefined
      const url = worldSocketURL()
      const connection = new WebSocket(`${url}?${scope}&progressive=true&terrain=true`)
      socket = connection
      invalidateAuthorization = (code) => {
        if (stopped || authorizationClose !== undefined) return
        authorizationClose = code
        accepting = false
        resetVisibility()
        connection.close(code)
      }
      connection.onopen = () => {
        if (!stopped) setStatus('syncing')
      }
      connection.onmessage = (message) => {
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
              setTerrainBlocks((blocks) => blocks ?? blockIndex(initialWorld.blocks))
              setStatus('live')
              terrain.watch(center.current, connection)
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
              setTerrainBlocks(null)
              setStatus('live')
              setTerrainDiscovery('ready')
            })
            return
          }
          if (['computer', 'block', 'log'].includes(event.message)) {
            pending.push(event)
            // Never retain an unbounded backlog if a hidden/overloaded tab falls behind.
            if (pending.length > 4096) {
              accepting = false
              clearBatch()
              connection.close(4000, 'Resync after live update backlog')
              return
            }
            // Apply manual poses on the next frame, preserving order with queued observations.
            if (event.message === 'computer' && event.data?.program_status === 'manual')
              batchFrame ??= requestAnimationFrame(flush)
            batchTimer ??= setTimeout(flush, 100)
          }
        } catch (error) {
          console.error('Invalid world stream event', error)
        }
      }
      connection.onclose = (event) => {
        accepting = false
        if (stopped) return
        invalidateAuthorization = undefined
        clearBatch()
        terrain.disconnect()
        chunked = false
        const code = authorizationClose ?? event.code
        if ([4003, 4401, 4403].includes(code) && authorizationClose === undefined) {
          resetVisibility()
        }
        if (code === 4401) {
          window.dispatchEvent(new Event('cc-auth-expired'))
          return
        }
        if (code === 4003) window.dispatchEvent(new Event('cc-auth-refresh'))
        setStatus('reconnecting')
        retry = setTimeout(connect, Math.min(1000 * 2 ** attempts++, 15000))
      }
      connection.onerror = () => connection.close()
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
  }, [worldId, dimension, cacheScope])

  return {
    ...world,
    blocks: terrainBlocks ?? world.blocks,
    ready: world.ready || terrainBlocks !== null,
    status,
    terrainAnchor,
    terrainDiscovery,
    visibilityEpoch,
    refreshBlock
  }
}
