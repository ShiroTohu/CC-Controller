import type { BlockData } from '../components/BlockData'
import { APIError, api } from './api'
import { BlockEdits, blockIndex, materializeBlocks } from './blockStore'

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
  publish: (blocks: BlockData[]) => void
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
  let terrain = blockIndex([])
  let active = new Set<string>()
  let generation = 0
  let epoch = 0
  let pacing: ReturnType<typeof setTimeout> | undefined
  let refresh: ReturnType<typeof setTimeout> | undefined
  let indexCursor: string | null = null
  let indexDue = 0
  let nearbyBatches = 0
  let receivedWatch = false
  let working = false
  let connected = false

  const publishEdits = (edits: BlockEdits): void => {
    const next = edits.commit()
    if (next === terrain) return
    // Keep the flat view tied to the same section maps used by the mesher and skylight.
    terrain = next
    publish(materializeBlocks(terrain))
  }

  const loadIndex = async (requestEpoch: number): Promise<void> => {
    const after = indexCursor ? `&after=${encodeURIComponent(indexCursor)}` : ''
    const page = await api<{ chunks: VersionedSection[]; next: string | null }>(
      `/blocks/chunk-index?${scope}${after}`
    )
    if (requestEpoch !== epoch) return
    for (const chunk of page.chunks) {
      const key = sectionKey(chunk)
      if (revisions.get(key) === chunk.revision) continue
      indexed.add(key)
      if (!pending.has(key)) pending.set(key, chunk)
    }
    indexCursor = page.next
    // Review off-screen terrain at a slower cadence than the camera's live watch.
    indexDue = indexCursor ? 0 : Date.now() + 15000
  }

  const drain = async (): Promise<void> => {
    if (working || pacing || !connected || !receivedWatch) return
    const near: VersionedSection[] = []
    const distant: VersionedSection[] = []
    for (const [key, chunk] of pending) (active.has(key) ? near : distant).push(chunk)
    const backgroundTurn = nearbyBatches >= 3 || !near.length
    const readingIndex = backgroundTurn && !distant.length && Date.now() >= indexDue
    const batch = (backgroundTurn && distant.length ? distant : near).slice(0, 4)
    if (!readingIndex && !batch.length) {
      if (!refresh) {
        refresh = setTimeout(
          () => {
            refresh = undefined
            void drain()
          },
          Math.max(0, indexDue - Date.now())
        )
      }
      return
    }

    const requestEpoch = epoch
    working = true
    if (refresh) clearTimeout(refresh)
    refresh = undefined
    let delay = 250
    try {
      if (readingIndex) {
        nearbyBatches = 0
        await loadIndex(requestEpoch)
        return
      }

      nearbyBatches = backgroundTurn && distant.length ? 0 : nearbyBatches + 1
      for (const chunk of batch) pending.delete(sectionKey(chunk))
      const response = await api<{ chunks: TerrainChunk[] }>(`/blocks/chunks?${scope}`, 'POST', {
        chunks: batch.map(({ x, y, z }) => ({
          x,
          y,
          z,
          revision: revisions.get(sectionKey({ x, y, z }))
        }))
      })
      if (requestEpoch !== epoch) return
      for (const chunk of batch) indexed.delete(sectionKey(chunk))
      const edits = new BlockEdits(terrain)
      for (const chunk of response.chunks) {
        const key = sectionKey(chunk)
        if (revisions.get(key) === chunk.revision) continue
        revisions.set(key, chunk.revision)
        edits.replaceChunk(key, chunk.blocks, chunk.air)
      }
      publishEdits(edits)
    } catch (error) {
      if (requestEpoch !== epoch || (error instanceof APIError && error.status === 401)) return
      delay = 1000
      if (readingIndex) {
        indexDue = Date.now() + 5000
      } else {
        for (const chunk of batch) {
          const key = sectionKey(chunk)
          if ((active.has(key) || indexed.has(key)) && !pending.has(key)) pending.set(key, chunk)
        }
      }
    } finally {
      working = false
      if (requestEpoch === epoch && connected) {
        pacing = setTimeout(() => {
          pacing = undefined
          void drain()
        }, delay)
      } else {
        void drain()
      }
    }
  }

  const disconnect = (): void => {
    epoch++
    connected = false
    receivedWatch = false
    pending.clear()
    indexed.clear()
    indexCursor = null
    indexDue = nearbyBatches = 0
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
        if (center && !chunks.length) {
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
          if (revisions.delete(key)) edits.replaceChunk(key, [])
          pending.delete(key)
          indexed.delete(key)
        } else if (revisions.get(key) !== chunk.revision) {
          pending.set(key, chunk)
        } else {
          pending.delete(key)
          indexed.delete(key)
        }
      }
      publishEdits(edits)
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
      publish(materializeBlocks(terrain))
    }
  }
}
