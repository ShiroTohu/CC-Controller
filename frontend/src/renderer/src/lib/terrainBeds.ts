import type { BlockData } from '../components/BlockData'
import type { Bounds } from './terrainBlockShapes.ts'

const colors = {
  white: '#e7e9e9',
  orange: '#f47716',
  magenta: '#c74eba',
  light_blue: '#3ab3da',
  yellow: '#fed83d',
  lime: '#80c71f',
  pink: '#f38baa',
  gray: '#474f52',
  light_gray: '#9d9d97',
  cyan: '#169c9c',
  purple: '#8932b8',
  blue: '#3c44aa',
  brown: '#835432',
  green: '#5e7c16',
  red: '#b02e26',
  black: '#1d1d21'
}
const facings = ['north', 'east', 'south', 'west']
const offsets = [[0, -1], [1, 0], [0, 1], [-1, 0]]

function bedDye(name: string): keyof typeof colors | undefined {
  if (!name.endsWith('_bed')) return undefined
  const dye = /^(?:minecraft:)?(.+)_bed$/.exec(name)?.[1]
  return dye && Object.hasOwn(colors, dye) ? (dye as keyof typeof colors) : undefined
}

export function isTerrainBed(name: string): boolean {
  return bedDye(name) !== undefined
}

export function terrainBedColor(name: string): string | undefined {
  const dye = bedDye(name)
  return dye && colors[dye]
}

export function terrainBed(
  block: BlockData,
  neighborAt: (x: number, y: number, z: number) => BlockData | null | undefined
): { skin: string; head: boolean; joined: boolean; angle: number; parts: Bounds[] } | undefined {
  const dye = bedDye(block.name)
  if (!dye) return undefined
  const facing = Math.max(0, facings.indexOf(String(block.state?.facing ?? block.direction)))
  const [dx, dz] = offsets[facing]
  const neighbor = (side: number): BlockData | undefined => {
    const other = neighborAt(block.x + dx * side, block.y, block.z + dz * side)
    const direction = other?.state?.facing ?? other?.direction
    return other?.name === block.name && (!direction || direction === facings[facing]) ? other : undefined
  }
  const ahead = neighbor(1)
  const behind = neighbor(-1)
  const head = block.state?.part === 'head' ||
    (block.state?.part !== 'foot' && !ahead && !!behind)
  const mate = head ? behind : ahead
  const joined = !!mate && mate.state?.part !== (head ? 'head' : 'foot')
  const z = head ? 0 : 13
  return {
    skin: `minecraft:entity/bed/${dye}`,
    head,
    joined,
    angle: facing * (Math.PI / 2),
    parts: [
      [0, 3, 0, 16, 9, 16],
      [0, 0, z, 3, 3, z + 3],
      [13, 0, z, 16, 3, z + 3]
    ]
  }
}

/** Mattress coordinates in the 64×64 Java bed entity skin, before facing rotation. */
export function bedTextureUV(
  head: boolean, axis: number, sign: number, x: number, y: number, z: number
): [number, number] {
  const row = head ? 0 : 22
  if (axis === 1) return [(sign > 0 ? 6 + x : 44 - x) / 64, (row + 6 + z) / 64]
  if (axis === 0) return [(sign > 0 ? 31 - y : y - 3) / 64, (row + 6 + z) / 64]
  return [((sign > 0 ? 22 : 6) + x) / 64, (row + y - 3) / 64]
}
