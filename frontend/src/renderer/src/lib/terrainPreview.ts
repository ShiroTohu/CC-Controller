import type { BlockData } from '../components/BlockData'
import { blockIndex } from './blockStore.ts'
import type { BlockSource, Cells } from './blockStore.ts'
import { PackedSection } from './packedTerrain.ts'

export interface TerrainPreviewView {
  left: number
  top: number
  scale: number
  width: number
  height: number
}

interface TerrainPreviewTile {
  x: number
  z: number
  block: BlockData
}

// A live terrain update replaces just the changed sections.
const sectionSurfaces = new WeakMap<Cells, Uint16Array>()

function sectionSurface(cells: Cells): Uint16Array {
  const cached = sectionSurfaces.get(cells)
  if (cached) return cached

  const columns = new Int16Array(16 * 16).fill(-1)
  const addCell = (cell: number): void => {
    const column = (cell >> 8) * 16 + (cell & 15)
    // In one column, a larger local cell ID means a higher Y.
    if (cell > columns[column]) columns[column] = cell
  }
  if (cells instanceof PackedSection) {
    for (let offset = 0; offset < cells.data.length; offset += 2) addCell(cells.data[offset])
  } else {
    for (const cell of cells.keys()) addCell(cell)
  }
  const surface = Uint16Array.from(columns.filter((cell) => cell >= 0))
  sectionSurfaces.set(cells, surface)
  return surface
}

/** Project known terrain only. At wide zooms, each canvas pixel needs at most one block. */
export function projectTerrainPreview(
  blocks: BlockSource,
  { left, top, scale, width, height }: TerrainPreviewView
): TerrainPreviewTile[] {
  const right = left + width / scale
  const bottom = top + height / scale
  const zoomedOut = scale < 1
  const firstX = Math.floor(left)
  const firstZ = Math.floor(top)
  const stride = zoomedOut ? width : Math.ceil(right) - firstX
  const samples = new Map<number, { cells: Cells; cell: number; y: number; x: number; z: number }>()

  for (const [id, cells] of blockIndex(blocks).chunks) {
    const [startX, startY, startZ] =
      cells instanceof PackedSection
        ? cells.origin
        : id.split(',').map((coordinate) => Number(coordinate) * 16)
    if (startX >= right || startX + 16 <= left || startZ >= bottom || startZ + 16 <= top) continue

    for (const cell of sectionSurface(cells)) {
      const worldX = startX + (cell & 15)
      const worldZ = startZ + (cell >> 8)
      if (worldX >= right || worldX + 1 <= left || worldZ >= bottom || worldZ + 1 <= top) continue
      const y = startY + ((cell >> 4) & 15)
      const x = (worldX - left) * scale
      const z = (worldZ - top) * scale
      const column = zoomedOut ? Math.min(width - 1, Math.max(0, Math.floor(x))) : worldX - firstX
      const row = zoomedOut ? Math.min(height - 1, Math.max(0, Math.floor(z))) : worldZ - firstZ
      const key = row * stride + column
      const previous = samples.get(key)
      if (!previous || y > previous.y) {
        samples.set(key, { cells, cell, y, x: zoomedOut ? column : x, z: zoomedOut ? row : z })
      }
    }
  }

  return Array.from(samples.values(), ({ cells, cell, x, z }) => ({
    x,
    z,
    block: cells.get(cell)!
  }))
}
