import type { BlockData } from '../components/BlockData'

type Cells = ReadonlyMap<number, BlockData>
export interface BlockIndex {
  chunks: ReadonlyMap<string, Cells>
  size: number
  version: object
  parentVersion?: object
  changed: ReadonlySet<string>
}

const indexes = new WeakMap<BlockData[], BlockIndex>()
const chunkArrays = new WeakMap<Cells, BlockData[]>()
const air = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'])
export const isAirBlock = (block: BlockData) => air.has(block.name)

export function sameBlockAppearance(a: BlockData, b: BlockData): boolean {
  if (a.name !== b.name || a.direction !== b.direction) return false
  if (a.state === b.state) return true
  const keys = Object.keys(a.state ?? {})
  return (
    keys.length === Object.keys(b.state ?? {}).length &&
    keys.every((key) => a.state?.[key] === b.state?.[key])
  )
}

export const blockChunkKey = (point: { x: number; y: number; z: number }) =>
  `${Math.floor(point.x / 16)},${Math.floor(point.y / 16)},${Math.floor(point.z / 16)}`
const cellKey = (point: { x: number; y: number; z: number }) =>
  (point.x & 15) | ((point.y & 15) << 4) | ((point.z & 15) << 8)

export function blockIndex(blocks: BlockData[]): BlockIndex {
  const existing = indexes.get(blocks)
  if (existing) return existing
  const chunks = new Map<string, Map<number, BlockData>>()
  let size = 0
  for (const block of blocks) {
    if (isAirBlock(block)) continue
    const id = blockChunkKey(block)
    let cells = chunks.get(id)
    if (!cells) {
      cells = new Map()
      chunks.set(id, cells)
    }
    const cell = cellKey(block)
    if (!cells.has(cell)) size++
    cells.set(cell, block)
  }
  const result = { chunks, size, version: {}, changed: new Set(chunks.keys()) }
  indexes.set(blocks, result)
  return result
}

export function indexedBlock(index: BlockIndex, point: { x: number; y: number; z: number }) {
  return index.chunks.get(blockChunkKey(point))?.get(cellKey(point))
}

export function chunkBlocks(cells: Cells, previous?: BlockData[]): BlockData[] {
  const existing = chunkArrays.get(cells)
  if (existing) return existing
  let same = previous?.length === cells.size
  let offset = 0
  if (same)
    for (const block of cells.values())
      if (previous![offset++] !== block) {
        same = false
        break
      }
  const result = same ? previous! : Array.from(cells.values())
  chunkArrays.set(cells, result)
  return result
}

/** Compatibility flat view: allocate one reference array, not a full coordinate map. */
export function materializeBlocks(index: BlockIndex): BlockData[] {
  const result = new Array<BlockData>(index.size)
  let offset = 0
  for (const cells of index.chunks.values())
    for (const block of cells.values()) result[offset++] = block
  indexes.set(result, index)
  return result
}

/** Copy only touched cell maps. Version markers never retain prior world indexes. */
export class BlockEdits {
  private chunks?: Map<string, Cells>
  private edited = new Map<string, Map<number, BlockData>>()
  private size: number
  private finished = false
  private base: BlockIndex
  constructor(base: BlockIndex) {
    this.base = base
    this.size = base.size
  }
  get(point: { x: number; y: number; z: number }) {
    return (this.chunks || this.base.chunks).get(blockChunkKey(point))?.get(cellKey(point))
  }
  private mutable(id: string) {
    if (this.finished) throw new Error('Block transaction already committed')
    this.chunks ||= new Map(this.base.chunks)
    let cells = this.edited.get(id)
    if (!cells) {
      cells = new Map(this.chunks.get(id))
      this.edited.set(id, cells)
    }
    // Re-inserting an emptied chunk preserves sequential event semantics.
    if (!this.chunks.has(id) || this.chunks.get(id) !== cells) this.chunks.set(id, cells)
    return cells
  }
  set(block: BlockData) {
    if (isAirBlock(block)) {
      this.delete(block)
      return
    }
    const cells = this.mutable(blockChunkKey(block)),
      cell = cellKey(block)
    if (!cells.has(cell)) this.size++
    cells.set(cell, block)
  }
  /** Replace one complete section from the versioned terrain API. */
  replaceChunk(id: string, blocks: BlockData[]): void {
    if (this.finished) throw new Error('Block transaction already committed')
    const previous = (this.chunks ?? this.base.chunks).get(id)
    const cells = new Map<number, BlockData>()
    for (const block of blocks) {
      if (!isAirBlock(block)) cells.set(cellKey(block), block)
    }
    let unchanged = (previous?.size ?? 0) === cells.size
    if (unchanged) {
      for (const [key, block] of cells) {
        const old = previous?.get(key)
        if (!old || !sameBlockAppearance(old, block)) {
          unchanged = false
          break
        }
      }
    }
    if (unchanged) return

    this.chunks ||= new Map(this.base.chunks)
    if (cells.size) this.chunks.set(id, cells)
    else this.chunks.delete(id)
    this.edited.set(id, cells)
    this.size += cells.size - (previous?.size ?? 0)
  }
  delete(point: { x: number; y: number; z: number }) {
    if (this.finished) throw new Error('Block transaction already committed')
    if (!this.get(point)) return
    const id = blockChunkKey(point),
      cells = this.mutable(id)
    if (cells.delete(cellKey(point))) this.size--
    if (!cells.size) this.chunks!.delete(id)
  }
  commit(): BlockIndex {
    if (this.finished) throw new Error('Block transaction already committed')
    this.finished = true
    return this.chunks
      ? {
          chunks: this.chunks,
          size: this.size,
          version: {},
          parentVersion: this.base.version,
          changed: new Set(this.edited.keys())
        }
      : this.base
  }
}
