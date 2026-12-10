import type { BlockData } from '../components/BlockData'
import { blockCellKey } from './manualView.ts'
import { blockChunkKey, blockIndex } from './blockStore.ts'
import type { BlockIndex, BlockSource, Cells } from './blockStore.ts'
import { localCell, PackedSection } from './packedTerrain.ts'

export type BlockTypeSort = 'name-asc' | 'name-desc' | 'count-desc' | 'count-asc'

export function sortBlockTypes(
  types: readonly [string, number][],
  sort: BlockTypeSort
): [string, number][] {
  return [...types].sort(([a, countA], [b, countB]) => {
    const name = a.localeCompare(b)
    if (sort === 'name-desc') return -name
    if (sort === 'count-desc') return countB - countA || name
    if (sort === 'count-asc') return countA - countB || name
    return name
  })
}

/** An empty selection means no filter, not an empty world. */
export function filterBlockTypes(
  blocks: BlockData[],
  selected: readonly string[],
  fadedCells?: ReadonlySet<string>
): { solid: BlockData[]; faded: BlockData[] } {
  if (!selected.length && !fadedCells?.size) return { solid: blocks, faded: [] as BlockData[] }
  const names = new Set(selected)
  const solid: BlockData[] = [],
    faded: BlockData[] = []
  for (const block of blocks)
    ((!selected.length || names.has(block.name)) && !fadedCells?.has(blockCellKey(block))
      ? solid
      : faded
    ).push(block)
  return { solid, faded }
}

function fadedSections(fadedCells?: ReadonlySet<string>): Map<string, Set<number>> {
  const sections = new Map<string, Set<number>>()
  for (const key of fadedCells ?? []) {
    const [x, y, z] = key.split(',').map(Number)
    const point = { x, y, z }
    const id = blockChunkKey(point)
    let cells = sections.get(id)
    if (!cells) sections.set(id, (cells = new Set()))
    cells.add(localCell(point))
  }
  return sections
}

/** Repartition only sections whose terrain or manual fade mask changed. */
export function terrainTypeFilter(selected: readonly string[]) {
  const names = new Set(selected)
  const byType = new WeakMap<Cells, [PackedSection?, PackedSection?]>()
  let previous:
    | { source: BlockIndex; masks: Map<string, Set<number>>; solid: BlockIndex; faded: BlockIndex }
    | undefined
  return (
    blocks: BlockSource,
    fadedCells?: ReadonlySet<string>
  ): { solid: BlockSource; faded: BlockSource } => {
    if (!names.size && !fadedCells?.size) {
      previous = undefined
      return { solid: blocks, faded: [] }
    }
    const source = blockIndex(blocks)
    const masks = fadedSections(fadedCells)
    const prior =
      previous && (source === previous.source || source.parentVersion === previous.source.version)
        ? previous
        : undefined
    const changed = new Set(
      prior ? (source === prior.source ? [] : source.changed) : source.chunks.keys()
    )
    if (prior) {
      for (const id of new Set([...masks.keys(), ...prior.masks.keys()])) {
        const mask = masks.get(id)
        const oldMask = prior.masks.get(id)
        if (mask?.size !== oldMask?.size || (mask && [...mask].some((cell) => !oldMask?.has(cell))))
          changed.add(id)
      }
      if (source === prior.source && !changed.size) return prior
    }

    const solid = new Map(prior?.solid.chunks)
    const faded = new Map(prior?.faded.chunks)
    let solidSize = prior?.solid.size ?? 0
    for (const id of changed) {
      const cells = source.chunks.get(id)
      const mask = masks.get(id)
      let visible: Cells | undefined = cells
      let translucent: Cells | undefined
      if (cells && (names.size || mask)) {
        let parts = mask ? undefined : byType.get(cells)
        if (!parts) {
          const section = cells instanceof PackedSection ? cells : PackedSection.from(id, cells)
          parts = section.partition(
            (name, cell) => (!names.size || names.has(name)) && !mask?.has(cell)
          )
          if (!mask) byType.set(cells, parts)
        }
        visible = parts[0]
        translucent = parts[1]
      }
      solidSize += (visible?.size ?? 0) - (solid.get(id)?.size ?? 0)
      if (visible) solid.set(id, visible)
      else solid.delete(id)
      if (translucent) faded.set(id, translucent)
      else faded.delete(id)
    }
    const filtered = (
      chunks: ReadonlyMap<string, Cells>,
      size: number,
      parent?: BlockIndex
    ): BlockIndex => ({
      chunks,
      size,
      air: source.air,
      changed,
      version: {},
      parentVersion: parent?.version
    })
    previous = {
      source,
      masks,
      solid: filtered(solid, solidSize, prior?.solid),
      faded: filtered(faded, source.size - solidSize, prior?.faded)
    }
    return previous
  }
}

const countsBySection = new WeakMap<PackedSection, Map<string, number>>()

export function worldBlockTypes(
  blocks: BlockSource,
  selected: readonly string[] = []
): [string, number][] {
  const counts = new Map<string, number>(selected.map((name) => [name, 0]))
  const add = (name: string, count: number): void => {
    counts.set(name, (counts.get(name) ?? 0) + count)
  }
  if (Array.isArray(blocks)) {
    for (const block of blocks) add(block.name, 1)
  } else {
    for (const cells of blocks.chunks.values()) {
      if (!(cells instanceof PackedSection)) {
        for (const block of cells.values()) add(block.name, 1)
        continue
      }
      let sectionCounts = countsBySection.get(cells)
      if (!sectionCounts) {
        sectionCounts = new Map()
        for (let offset = 1; offset < cells.data.length; offset += 2) {
          const { name } = cells.palette[cells.data[offset]]
          sectionCounts.set(name, (sectionCounts.get(name) ?? 0) + 1)
        }
        countsBySection.set(cells, sectionCounts)
      }
      for (const [name, count] of sectionCounts) add(name, count)
    }
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b))
}
