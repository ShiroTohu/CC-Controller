import type { BlockData } from '../components/BlockData'
import { sameBlockState } from './blockState.ts'
import { localCell, PackedAir, PackedSection } from './packedTerrain.ts'
import type { TerrainPoint as Point } from './packedTerrain.ts'

export type Cells = ReadonlyMap<number, BlockData> | PackedSection
export type BlockSource = BlockData[] | BlockIndex
export type BlockGroup = BlockData[] | PackedSection
export interface BlockIndex {
  chunks: ReadonlyMap<string, Cells>
  air: ReadonlyMap<string, ReadonlySet<number> | PackedAir>
  size: number
  version: object
  parentVersion?: object
  changed: ReadonlySet<string>
}

const indexes = new WeakMap<BlockData[], BlockIndex>()
const chunkArrays = new WeakMap<ReadonlyMap<number, BlockData>, BlockData[]>()
const air = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'])
export const isAirBlock = (block: BlockData) => air.has(block.name)

// A scanned turtle is transient terrain, not an enrolled device or observed air.
const isScannedTurtle = ({ name }: BlockData): boolean =>
  name === 'computercraft:turtle_normal' || name === 'computercraft:turtle_advanced'

export function sameBlockAppearance(a: BlockData, b: BlockData): boolean {
  return (
    a.name === b.name &&
    a.direction === b.direction &&
    sameBlockState(a.state, b.state) &&
    sameBlockState(a.manual_state, b.manual_state)
  )
}

const sameStoredState = (a: BlockData['state'], b: BlockData['state']): boolean =>
  a === b || (a != null && b != null && sameBlockState(a, b))

export const blockChunkKey = (point: Point) =>
  `${Math.floor(point.x / 16)},${Math.floor(point.y / 16)},${Math.floor(point.z / 16)}`
const cellKey = localCell

export function blockIndex(blocks: BlockSource): BlockIndex {
  if (!Array.isArray(blocks)) return blocks
  const existing = indexes.get(blocks)
  if (existing) return existing
  const chunks = new Map<string, Map<number, BlockData>>()
  const knownAir = new Map<string, Set<number>>()
  let size = 0
  for (const block of blocks) {
    const id = blockChunkKey(block)
    const cell = cellKey(block)
    if (isAirBlock(block) || isScannedTurtle(block)) {
      if (isAirBlock(block)) {
        let section = knownAir.get(id)
        if (!section) knownAir.set(id, (section = new Set()))
        section.add(cell)
      } else {
        knownAir.get(id)?.delete(cell)
      }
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

export function chunkBlocks(cells: Cells, previous?: BlockGroup): BlockGroup {
  if (cells instanceof PackedSection) return cells
  const existing = chunkArrays.get(cells)
  if (existing) return existing
  const previousArray = Array.isArray(previous) ? previous : undefined
  let same = previousArray?.length === cells.size
  let offset = 0
  if (same)
    for (const block of cells.values())
      if (previousArray![offset++] !== block) {
        same = false
        break
      }
  const result = same ? previousArray! : Array.from(cells.values())
  chunkArrays.set(cells, result)
  return result
}

export function* worldBlocks(blocks: BlockSource): IterableIterator<BlockData> {
  if (Array.isArray(blocks)) yield* blocks
  else for (const cells of blocks.chunks.values()) yield* cells.values()
}

export function firstBlock(blocks: BlockSource): BlockData | undefined {
  return Array.isArray(blocks) ? blocks[0] : worldBlocks(blocks).next().value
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
  private replaced = new Set<string>()
  private airUpdates = new Map<string, Set<number> | PackedAir>()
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
      const previous = this.chunks.get(id)
      cells =
        previous instanceof PackedSection
          ? new Map(Array.from(previous, (block) => [cellKey(block), block]))
          : new Map(previous)
      this.edited.set(id, cells)
    }
    // Re-inserting an emptied chunk preserves sequential event semantics.
    if (!this.chunks.has(id) || this.chunks.get(id) !== cells) this.chunks.set(id, cells)
    return cells
  }
  set(block: BlockData) {
    if (this.finished) throw new Error('Block transaction already committed')
    if (isScannedTurtle(block)) {
      this.delete(block)
      return
    }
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
      if (isScannedTurtle(block)) {
        nextAir.delete(cell)
        cells.delete(cell)
      } else if (isAirBlock(block)) {
        nextAir.add(cell)
      } else {
        cells.set(cell, block)
      }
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
        if (
          !old ||
          old.name !== block.name ||
          old.direction !== block.direction ||
          !sameStoredState(old.state, block.state) ||
          !sameStoredState(old.manual_state, block.manual_state) ||
          old.state_revision !== block.state_revision
        ) {
          unchanged = false
          break
        }
      }
    }
    if (unchanged) return

    this.replaceCells(id, cells.size ? PackedSection.from(id, cells) : undefined, previous)
  }
  /** Adopt an already packed section from a validated local cache entry. */
  restoreChunk(id: string, cells?: PackedSection, air?: PackedAir): void {
    if (this.finished) throw new Error('Block transaction already committed')
    const previous = (this.chunks ?? this.base.chunks).get(id)
    if (air?.size || this.airUpdates.has(id) || this.base.air.has(id))
      this.airUpdates.set(id, air ?? new Set())
    if (cells?.size || previous?.size) this.replaceCells(id, cells, previous)
  }
  private replaceCells(id: string, cells: PackedSection | undefined, previous?: Cells): void {
    this.chunks ||= new Map(this.base.chunks)
    if (cells?.size) this.chunks.set(id, cells)
    else this.chunks.delete(id)
    this.edited.delete(id)
    this.replaced.add(id)
    this.size += (cells?.size ?? 0) - (previous?.size ?? 0)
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
    if (!(edited instanceof Set)) this.airUpdates.set(id, (edited = new Set(existing)))
    if (known) edited.add(cell)
    else edited.delete(cell)
  }
  commit(): BlockIndex {
    if (this.finished) throw new Error('Block transaction already committed')
    this.finished = true
    if (!this.chunks && !this.airUpdates.size) return this.base
    const knownAir = this.airUpdates.size ? new Map(this.base.air) : undefined
    for (const [id, cells] of this.airUpdates) {
      if (cells.size) knownAir?.set(id, cells instanceof PackedAir ? cells : new PackedAir(cells))
      else knownAir?.delete(id)
    }
    return {
      chunks: this.chunks ?? this.base.chunks,
      air: knownAir ?? this.base.air,
      size: this.size,
      version: {},
      parentVersion: this.base.version,
      changed: new Set([...this.edited.keys(), ...this.replaced, ...this.airUpdates.keys()])
    }
  }
}
