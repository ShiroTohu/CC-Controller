import type { BlockData } from '../components/BlockData'
import { APIError, api } from './api.ts'
import { BlockEdits, blockIndex } from './blockStore.ts'
import type { BlockIndex } from './blockStore.ts'

export interface Section {
  x: number
  y: number
  z: number
}

interface VersionedSection extends Section {
  revision: string
}

interface TerrainChunk extends VersionedSection {
  blocks: BlockData[]
  air?: number[]
}

export type TerrainDiscovery = 'discovering' | 'loading' | 'ready'

interface TerrainObservers {
  discovery?: (stage: TerrainDiscovery) => void
  authorizationLost?: (status: number) => void
}

const MAX_INDEX_BACKLOG = 96
const BATCH_SIZE = 8
const REQUEST_INTERVAL_MS = 250
// Two tabs can continue paging without exhausting the shared index-read limit.
const INDEX_PAGE_INTERVAL_MS = 1000
const INDEX_REFRESH_MS = 15000

function retryAt(error: unknown, fallback: number): number {
  const now = Date.now()
  const header = error instanceof APIError && error.status === 429 ? error.retryAfter : undefined
  if (header?.trim()) {
    const seconds = Number(header)
    if (Number.isFinite(seconds) && seconds >= 0) return now + seconds * 1000
    const date = Date.parse(header)
    if (Number.isFinite(date)) return Math.max(now, date)
  }
  return now + fallback
}

export const sectionAt = (position: Section): Section => ({
  x: Math.floor(position.x / 16),
  y: Math.floor(position.y / 16),
  z: Math.floor(position.z / 16)
})

export const sectionKey = ({ x, y, z }: Section): string => `${x},${y},${z}`

export function nearbySections(center: Section | null): Section[] {
  if (!center) return []
  const sections: Section[] = []
  for (let x = center.x - 2; x <= center.x + 2; x++) {
    for (let z = center.z - 2; z <= center.z + 2; z++) {
      for (let y = center.y - 1; y <= center.y + 1; y++) {
        if (Math.abs(x) <= 1875000 && Math.abs(z) <= 1875000 && y >= -4 && y <= 20) {
          sections.push({ x, y, z })
        }
      }
    }
  }
  const distance = (point: Section): number =>
    Math.abs(point.x - center.x) + Math.abs(point.y - center.y) + Math.abs(point.z - center.z)
  return sections.sort((a, b) => distance(a) - distance(b))
}

export function terrainChunks(
  scope: string,
  publish: (blocks: BlockIndex) => void,
  observers: TerrainObservers = {}
): {
  watch: (center: Section | null, socket?: WebSocket) => void
  change: (data: { generation: number; chunks: VersionedSection[] }) => void
  refreshAt: (point: Section) => void
  disconnect: () => void
  clear: () => void
} {
  const revisions = new Map<string, string>()
  const pending = new Map<string, VersionedSection>()
  const indexed = new Set<string>()
  let inFlight: Set<string> | undefined
  let terrain = blockIndex([])
  let active = new Set<string>()
  let generation = 0
  let epoch = 0
  let pacing: ReturnType<typeof setTimeout> | undefined
  let refresh: ReturnType<typeof setTimeout> | undefined
  let indexCursor: string | null = null
  let indexDue = 0
  let bodyDue = 0
  let nearbyBatches = 0
  let preferIndex = true
  let receivedWatch = false
  let request: AbortController | undefined
  let connected = false
  let indexComplete = false
  let discovery: TerrainDiscovery = 'discovering'

  const updateDiscovery = (): void => {
    // Once the first pass is served, routine revision refreshes do not make
    // the existing coverage disappear or turn it back into initial loading.
    if (discovery === 'ready') return
    const next = !indexComplete ? 'discovering' : indexed.size ? 'loading' : 'ready'
    if (discovery === next) return
    discovery = next
    observers.discovery?.(discovery)
  }

  const publishEdits = (edits: BlockEdits): void => {
    const next = edits.commit()
    if (next === terrain) return
    terrain = next
    publish(terrain)
  }

  const loadIndex = async (requestEpoch: number, signal: AbortSignal): Promise<void> => {
    const after = indexCursor ? `&after=${encodeURIComponent(indexCursor)}` : ''
    const page = await api<{ chunks: VersionedSection[]; next: string | null }>(
      `/blocks/chunk-index?${scope}${after}`,
      'GET',
      undefined,
      undefined,
      signal
    )
    if (requestEpoch !== epoch) return
    for (const chunk of page.chunks) {
      const key = sectionKey(chunk)
      if (revisions.get(key) === chunk.revision) continue
      indexed.add(key)
      if (!pending.has(key)) pending.set(key, chunk)
    }
    indexCursor = page.next
    if (indexCursor === null) indexComplete = true
    updateDiscovery()
    // Review off-screen terrain at a slower cadence than the camera's live watch.
    indexDue = Date.now() + (indexCursor ? INDEX_PAGE_INTERVAL_MS : INDEX_REFRESH_MS)
  }

  const drain = async (): Promise<void> => {
    if (request || pacing || !connected || !receivedWatch) return
    const near: VersionedSection[] = []
    const distant: VersionedSection[] = []
    const now = Date.now()
    if (now >= bodyDue) {
      for (const [key, chunk] of pending) (active.has(key) ? near : distant).push(chunk)
    }
    const canPageIndex = indexed.size < MAX_INDEX_BACKLOG
    const indexReady = canPageIndex && now >= indexDue
    const backgroundTurn = nearbyBatches >= 2 || !near.length
    // Alternate eligible background work. Draining a page's bodies before
    // asking for the next page can leave entire regions undiscovered for seconds.
    const readingIndex = backgroundTurn && indexReady && (preferIndex || !distant.length)
    const readingDistant = backgroundTurn && !readingIndex && distant.length > 0
    const batch = (readingDistant ? distant : near).slice(0, BATCH_SIZE)
    if (refresh) clearTimeout(refresh)
    refresh = undefined
    if (!readingIndex && !batch.length) {
      const next = Math.min(canPageIndex ? indexDue : Infinity, pending.size ? bodyDue : Infinity)
      if (Number.isFinite(next)) refresh = setTimeout(() => void drain(), Math.max(0, next - now))
      return
    }

    const requestEpoch = epoch
    const controller = new AbortController()
    request = controller
    try {
      if (readingIndex) {
        nearbyBatches = 0
        preferIndex = false
        await loadIndex(requestEpoch, controller.signal)
        return
      }

      if (readingDistant) {
        nearbyBatches = 0
        preferIndex = true
      } else {
        nearbyBatches = Math.min(nearbyBatches + 1, 2)
      }
      inFlight = new Set(batch.map(sectionKey))
      for (const key of inFlight) pending.delete(key)
      const response = await api<{ chunks: TerrainChunk[] }>(
        `/blocks/chunks?${scope}`,
        'POST',
        {
          chunks: batch.map(({ x, y, z }) => ({
            x,
            y,
            z,
            revision: revisions.get(sectionKey({ x, y, z }))
          }))
        },
        undefined,
        controller.signal
      )
      if (requestEpoch !== epoch) return
      const edits = new BlockEdits(terrain)
      for (const chunk of response.chunks) {
        const key = sectionKey(chunk)
        if (!inFlight?.has(key)) continue
        if (revisions.get(key) === chunk.revision) continue
        revisions.set(key, chunk.revision)
        edits.replaceChunk(key, chunk.blocks, chunk.air)
      }
      for (const key of inFlight ?? []) {
        if (!pending.has(key)) indexed.delete(key)
      }
      publishEdits(edits)
      updateDiscovery()
    } catch (error) {
      if (requestEpoch !== epoch) return
      if (
        error instanceof APIError &&
        [401, 403, 404].includes(error.status) &&
        observers.authorizationLost
      ) {
        observers.authorizationLost(error.status)
        return
      }
      if (error instanceof APIError && error.status === 401) return
      if (readingIndex) {
        indexDue = retryAt(error, 5000)
      } else {
        bodyDue = retryAt(error, 1000)
        for (const chunk of batch) {
          const key = sectionKey(chunk)
          if (inFlight?.has(key) && (active.has(key) || indexed.has(key)) && !pending.has(key)) {
            pending.set(key, chunk)
          }
        }
      }
    } finally {
      if (request === controller) {
        inFlight = undefined
        request = undefined
        if (connected) {
          pacing = setTimeout(() => {
            pacing = undefined
            void drain()
          }, REQUEST_INTERVAL_MS)
        }
      }
    }
  }

  const disconnect = (): void => {
    epoch++
    connected = false
    receivedWatch = false
    request?.abort()
    request = undefined
    pending.clear()
    indexed.clear()
    inFlight = undefined
    indexCursor = null
    indexComplete = false
    indexDue = bodyDue = nearbyBatches = 0
    preferIndex = true
    if (pacing) clearTimeout(pacing)
    if (refresh) clearTimeout(refresh)
    pacing = refresh = undefined
  }

  return {
    watch(center, socket) {
      const chunks = nearbySections(center)
      const next = new Set(chunks.map(sectionKey))
      const changed = next.size !== active.size || [...next].some((key) => !active.has(key))
      if (changed) {
        active = next
        for (const key of pending.keys()) {
          if (!active.has(key) && !indexed.has(key)) pending.delete(key)
        }
      }
      if (socket?.readyState === WebSocket.OPEN && (changed || !connected)) {
        connected = true
        socket.send(JSON.stringify({ generation: ++generation, chunks }))
        if (!chunks.length) {
          receivedWatch = true
          void drain()
        }
      }
    },
    change(data) {
      if (!connected || data.generation !== generation) return
      receivedWatch = true
      const edits = new BlockEdits(terrain)
      for (const chunk of data.chunks) {
        const key = sectionKey(chunk)
        if (!active.has(key)) continue
        if (chunk.revision.endsWith(':0')) {
          // A body read may have taken its snapshot before this removal.
          inFlight?.delete(key)
          if (revisions.delete(key)) edits.replaceChunk(key, [])
          pending.delete(key)
          indexed.delete(key)
        } else if (revisions.get(key) !== chunk.revision) {
          pending.set(key, chunk)
        } else {
          pending.delete(key)
          if (!inFlight?.has(key)) indexed.delete(key)
        }
      }
      publishEdits(edits)
      updateDiscovery()
      void drain()
    },
    refreshAt(point) {
      if (!connected) return
      const chunk = sectionAt(point)
      const key = sectionKey(chunk)
      indexed.add(key)
      if (!pending.has(key)) pending.set(key, { ...chunk, revision: revisions.get(key) ?? '' })
      void drain()
    },
    disconnect,
    clear() {
      disconnect()
      revisions.clear()
      terrain = blockIndex([])
      discovery = 'discovering'
      observers.discovery?.(discovery)
      publish(terrain)
    }
  }
}
