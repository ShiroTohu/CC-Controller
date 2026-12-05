import type { BlockData } from '../components/BlockData'
import { blockCellKey } from './manualView.ts'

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

export function worldBlockTypes(
  blocks: BlockData[],
  selected: readonly string[] = []
): [string, number][] {
  const counts = new Map<string, number>(selected.map((name) => [name, 0]))
  for (const block of blocks) counts.set(block.name, (counts.get(block.name) ?? 0) + 1)
  return [...counts].sort(([a], [b]) => a.localeCompare(b))
}
