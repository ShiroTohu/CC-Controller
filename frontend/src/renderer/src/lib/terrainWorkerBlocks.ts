import type { BlockData } from '../components/BlockData'
import { effectiveBlockState } from './blockState.ts'
import { cellPosition, localCell, PackedSection } from './packedTerrain.ts'
import type { SectionOrigin, TerrainStyle } from './packedTerrain.ts'
import type { BlockGroup } from './blockStore.ts'

export type PackedBlocks = [number, SectionOrigin, Uint16Array, readonly TerrainStyle[]]

/** Pack one 16³ section or a subset of it for the mesh worker. */
export function packBlocks(id: number, blocks: BlockGroup): PackedBlocks {
  if (blocks instanceof PackedSection) {
    // The worker owns the transferred copy; picking and later jobs keep the resident buffer.
    return [id, blocks.origin, blocks.data.slice(), blocks.palette]
  }
  const first = blocks[0]
  const origin: SectionOrigin = first ? [first.x & ~15, first.y & ~15, first.z & ~15] : [0, 0, 0]
  const [originX, originY, originZ] = origin
  const data = new Uint16Array(blocks.length * 2)
  const styles: TerrainStyle[] = []
  const styleIds = new Map<string, number>()
  blocks.forEach((block, i) => {
    const { x, y, z, name, direction } = block
    if ((x & ~15) !== originX || (y & ~15) !== originY || (z & ~15) !== originZ) {
      throw new Error('Mesh worker input spans more than one terrain section')
    }
    const state = effectiveBlockState(block)
    const properties = state ? JSON.stringify(Object.entries(state).sort()) : ''
    const key = `${name}\0${direction ?? ''}\0${properties}`
    let style = styleIds.get(key)
    if (style === undefined) {
      style = styles.length
      styleIds.set(key, style)
      styles.push({ name, direction, state })
    }
    data[i * 2] = localCell(block)
    data[i * 2 + 1] = style
  })
  return [id, origin, data, styles]
}

export function unpackBlocks(
  origin: SectionOrigin,
  data: Uint16Array,
  styles: readonly TerrainStyle[]
): BlockData[] {
  const blocks: BlockData[] = []
  for (let i = 0; i < data.length; i += 2) {
    blocks.push({ ...cellPosition(origin, data[i]), ...styles[data[i + 1]] })
  }
  return blocks
}
