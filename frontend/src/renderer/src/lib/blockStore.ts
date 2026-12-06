import type { BlockData } from '../components/BlockData'
import { sameBlockState } from './blockState.ts'
import type { BlockWithManualState } from './blockState.ts'

type Cells = ReadonlyMap<number, BlockData>
type Point = Pick<BlockData, 'x' | 'y' | 'z'>
export interface BlockIndex {
  chunks: ReadonlyMap<string, Cells>
  air: ReadonlyMap<string, ReadonlySet<number>>
  size: number
  version: object
  parentVersion?: object
  changed: ReadonlySet<string>
}

const indexes = new WeakMap<BlockData[], BlockIndex>()
const chunkArrays = new WeakMap<Cells, BlockData[]>()
const air = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'])
export const isAirBlock = (block: BlockData) => air.has(block.name)

export function sameBlockAppearance(a: BlockWithManualState, b: BlockWithManualState): boolean {
  return (
    a.name === b.name &&
    a.direction === b.direction &&
    sameBlockState(a.state, b.state) &&
    sameBlockState(a.manual_state, b.manual_state)
  )
}

export const blockChunkKey = (point: Point) =>
  `${Math.floor(point.x / 16)},${Math.floor(point.y / 16)},${Math.floor(point.z / 16)}`
const cellKey = (point: Point) => (point.x & 15) | ((point.y & 15) << 4) | ((point.z & 15) << 8)

export function blockIndex(blocks: BlockData[]): BlockIndex {
  const existing = indexes.get(blocks)
  if (existing) return existing
  const chunks = new Map<string, Map<number, BlockData>>()
  const knownAir = new Map<string, Set<number>>()
  let size = 0
  for (const block of blocks) {
    const id = blockChunkKey(block)
    const cell = cellKey(block)
    if (isAirBlock(block)) {
      let section = knownAir.get(id)
      if (!section) knownAir.set(id, (section = new Set()))
      section.add(cell)
      const cells = chunks.get(id)
      if (cells?.delete(cell)) {
        size--
        if (!cells.size) chunks.delete(id)
      }
      continue
    }
    knownAir.get(id)?.delete(cell)
    let cells = chunks.get(id)
    if (!cells) {
      cells = new Map()
      chunks.set(id, cells)
    }
    if (!cells.has(cell)) size++
    cells.set(cell, block)
  }
  const result = { chunks, air: knownAir, size, version: {}, changed: new Set(chunks.keys()) }
  indexes.set(blocks, result)
  return result
}

export function indexedBlock(index: BlockIndex, point: Point) {
  return index.chunks.get(blockChunkKey(point))?.get(cellKey(point))
}

/** An absent observation says nothing about a cell's ability to support an attachment. */
export function observedNeighbor(index: BlockIndex, point: Point): BlockData | null | undefined {
  const id = blockChunkKey(point)
  const cell = cellKey(point)
  return index.chunks.get(id)?.get(cell) ?? (index.air.get(id)?.has(cell) ? null : undefined)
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
  private airUpdates = new Map<string, Set<number>>()
  private size: number
  private finished = false
  private base: BlockIndex
  constructor(base: BlockIndex) {
    this.base = base
    this.size = base.size
  }
  get(point: Point) {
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
    if (this.finished) throw new Error('Block transaction already committed')
    const id = blockChunkKey(block)
    const cell = cellKey(block)
    if (isAirBlock(block)) {
      this.deleteBlock(id, cell)
      this.setAir(id, cell, true)
      return
    }
    this.setAir(id, cell, false)
    const cells = this.mutable(id)
    if (!cells.has(cell)) this.size++
    cells.set(cell, block)
  }
  /** Replace one complete section from the versioned terrain API. */
  replaceChunk(id: string, blocks: BlockData[], airCells: readonly number[] = []): void {
    if (this.finished) throw new Error('Block transaction already committed')
    const previous = (this.chunks ?? this.base.chunks).get(id)
    const previousAir = this.airUpdates.get(id) ?? this.base.air.get(id)
    const nextAir = new Set(airCells)
    const cells = new Map<number, BlockData>()
    for (const block of blocks) {
      const cell = cellKey(block)
      if (isAirBlock(block)) nextAir.add(cell)
      else cells.set(cell, block)
    }
    for (const cell of cells.keys()) nextAir.delete(cell)
    if (
      nextAir.size !== (previousAir?.size ?? 0) ||
      [...nextAir].some((cell) => !previousAir?.has(cell))
    )
      this.airUpdates.set(id, nextAir)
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
  delete(point: Point) {
    if (this.finished) throw new Error('Block transaction already committed')
    const id = blockChunkKey(point)
    const cell = cellKey(point)
    this.deleteBlock(id, cell)
    this.setAir(id, cell, false)
  }
  private deleteBlock(id: string, cell: number): void {
    if (!(this.chunks ?? this.base.chunks).get(id)?.has(cell)) return
    const cells = this.mutable(id)
    cells.delete(cell)
    this.size--
    if (!cells.size) this.chunks!.delete(id)
  }
  private setAir(id: string, cell: number, known: boolean): void {
    let edited = this.airUpdates.get(id)
    const existing = edited ?? this.base.air.get(id)
    if ((existing?.has(cell) ?? false) === known) return
    if (!edited) this.airUpdates.set(id, (edited = new Set(existing)))
    if (known) edited.add(cell)
    else edited.delete(cell)
  }
  commit(): BlockIndex {
    if (this.finished) throw new Error('Block transaction already committed')
    this.finished = true
    if (!this.chunks && !this.airUpdates.size) return this.base
    const knownAir = this.airUpdates.size ? new Map(this.base.air) : undefined
    for (const [id, cells] of this.airUpdates) {
      if (cells.size) knownAir?.set(id, cells)
      else knownAir?.delete(id)
    }
    return {
      chunks: this.chunks ?? this.base.chunks,
      air: knownAir ?? this.base.air,
      size: this.size,
      version: {},
      parentVersion: this.base.version,
      changed: new Set([...this.edited.keys(), ...this.airUpdates.keys()])
    }
  }
}
