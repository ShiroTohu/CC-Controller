import type { BlockData } from '../components/BlockData'
import { blockCellKey } from './manualView.ts'
import type { BlockIndex, BlockSource, Cells } from './blockStore.ts'
import { cellPosition, PackedSection } from './packedTerrain.ts'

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

/** Keep one compact filtered view per section and reuse it until the section changes. */
export function terrainTypeFilter(selected: readonly string[], fadedCells?: ReadonlySet<string>) {
  const names = new Set(selected)
  const sections = new WeakMap<PackedSection, [PackedSection?, PackedSection?]>()
  let previous: { source: BlockIndex; solid: BlockIndex; faded: BlockIndex } | undefined
  return (blocks: BlockSource): { solid: BlockSource; faded: BlockSource } => {
    if (!names.size && !fadedCells?.size) return { solid: blocks, faded: [] }
    if (Array.isArray(blocks)) return filterBlockTypes(blocks, selected, fadedCells)
    const solid = new Map<string, Cells>()
    const faded = new Map<string, Cells>()
    let solidSize = 0
    for (const [id, cells] of blocks.chunks) {
      const section = cells instanceof PackedSection ? cells : PackedSection.from(id, cells)
      let parts = sections.get(section)
      if (!parts) {
        parts = section.partition(
          (name, cell) =>
            (!names.size || names.has(name)) &&
            (!fadedCells?.size || !fadedCells.has(blockCellKey(cellPosition(section.origin, cell))))
        )
        sections.set(section, parts)
      }
      const [visible, translucent] = parts
      if (visible) {
        solid.set(id, visible)
        solidSize += visible.size
      }
      if (translucent) faded.set(id, translucent)
    }
    const filtered = (
      chunks: ReadonlyMap<string, Cells>,
      size: number,
      parent?: BlockIndex
    ): BlockIndex => ({
      chunks,
      size,
      air: blocks.air,
      changed: blocks.changed,
      version: {},
      parentVersion: blocks.parentVersion === previous?.source.version ? parent?.version : undefined
    })
    previous = {
      source: blocks,
      solid: filtered(solid, solidSize, previous?.solid),
      faded: filtered(faded, blocks.size - solidSize, previous?.faded)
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
