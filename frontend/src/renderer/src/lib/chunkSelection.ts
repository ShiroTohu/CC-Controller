import { TERRAIN_CHUNK_SIZE } from './terrainMeshing.ts'

export type ChunkCoordinate = { x: number; z: number }
export type ViewportTool = 'cursor' | 'chunk-select' | 'route'
export type ChunkBrushMode = 'toggle' | 'fill'
export const MAX_SELECTED_CHUNKS = 4096

/** Blocks are integer-centred: chunk edges are at 16n − 0.5, not 16n. */
export function chunkAtPoint(x: number, z: number): ChunkCoordinate | null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null
  return {
    x: Math.floor((x + 0.5) / TERRAIN_CHUNK_SIZE),
    z: Math.floor((z + 0.5) / TERRAIN_CHUNK_SIZE)
  }
}

export function chunkCenter(chunk: ChunkCoordinate): [number, number] {
  const offset = (TERRAIN_CHUNK_SIZE - 1) / 2
  return [chunk.x * TERRAIN_CHUNK_SIZE + offset, chunk.z * TERRAIN_CHUNK_SIZE + offset]
}

export function chunkKey(chunk: ChunkCoordinate): string {
  return `${chunk.x}:${chunk.z}`
}

/** Inclusive XZ rectangle, bounded to the maximum selection size. */
export function chunkRectangle(from: ChunkCoordinate, to: ChunkCoordinate): ChunkCoordinate[] {
  if (![from.x, from.z, to.x, to.z].every(Number.isSafeInteger)) return []
  const minX = Math.min(from.x, to.x),
    maxX = Math.max(from.x, to.x)
  const minZ = Math.min(from.z, to.z),
    maxZ = Math.max(from.z, to.z)
  if ((maxX - minX + 1) * (maxZ - minZ + 1) > MAX_SELECTED_CHUNKS) return []
  const chunks: ChunkCoordinate[] = []
  for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) chunks.push({ x, z })
  return chunks
}

/** A bounded one-chunk-wide line fills gaps between delivered pointer events. */
export function chunkStroke(from: ChunkCoordinate, to: ChunkCoordinate): ChunkCoordinate[] {
  if (![from.x, from.z, to.x, to.z].every(Number.isSafeInteger)) return []
  const dx = Math.abs(to.x - from.x),
    dz = Math.abs(to.z - from.z)
  if (Math.max(dx, dz) >= MAX_SELECTED_CHUNKS) return [to]
  const sx = from.x < to.x ? 1 : -1,
    sz = from.z < to.z ? 1 : -1
  let x = from.x,
    z = from.z,
    error = dx - dz
  const chunks: ChunkCoordinate[] = []
  while (true) {
    chunks.push({ x, z })
    if (x === to.x && z === to.z) return chunks
    const step = 2 * error
    if (step > -dz) {
      error -= dz
      x += sx
    }
    if (step < dx) {
      error += dx
      z += sz
    }
  }
}

/** Painting/erasing is idempotent, including when a stroke revisits a chunk. */
export function paintChunks(
  current: ChunkCoordinate[],
  stroke: ChunkCoordinate[],
  erase: boolean
): ChunkCoordinate[] {
  const selected = new Map(current.map((chunk) => [chunkKey(chunk), chunk]))
  let changed = false
  for (const chunk of stroke) {
    const key = chunkKey(chunk)
    if (erase) changed = selected.delete(key) || changed
    else if (!selected.has(key) && selected.size < MAX_SELECTED_CHUNKS) {
      selected.set(key, chunk)
      changed = true
    }
  }
  return changed ? [...selected.values()] : current
}

/** Each delivered brush segment toggles unique cells; a stroke tracks prior visits separately. */
export function applyChunkBrush(
  current: ChunkCoordinate[],
  stroke: ChunkCoordinate[],
  mode: ChunkBrushMode
): ChunkCoordinate[] {
  if (mode === 'fill') return paintChunks(current, stroke, false)
  const selected = new Map(current.map((chunk) => [chunkKey(chunk), chunk]))
  const visited = new Set<string>()
  let changed = false
  for (const chunk of stroke) {
    const key = chunkKey(chunk)
    if (visited.has(key)) continue
    visited.add(key)
    if (selected.delete(key)) changed = true
    else if (selected.size < MAX_SELECTED_CHUNKS) {
      selected.set(key, chunk)
      changed = true
    }
  }
  return changed ? [...selected.values()] : current
}
