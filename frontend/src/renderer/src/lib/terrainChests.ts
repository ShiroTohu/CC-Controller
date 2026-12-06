import type { BlockData } from '../components/BlockData'
import type { Bounds } from './terrainBlockShapes'

interface ChestPart {
  bounds: Bounds
  kind: 'body' | 'lid' | 'latch'
}

const chestSkins: Readonly<Record<string, string>> = {
  chest: 'normal',
  trapped_chest: 'trapped',
  ender_chest: 'ender'
}

const chestFacings = ['south', 'west', 'north', 'east']

export function isTerrainChest(name: string): boolean {
  return /^(?:minecraft:)?(?:trapped_|ender_)?chest$/.test(name)
}

export function terrainChest(block: BlockData):
  | {
      parts: ChestPart[]
      skin: string
      half: '' | '_left' | '_right'
      angle: number
    }
  | undefined {
  if (!isTerrainChest(block.name)) return undefined
  const id = block.name.replace(/^minecraft:/, '')
  const skin = `minecraft:entity/chest/${chestSkins[id]}`
  const type = id === 'ender_chest' ? 'single' : block.state?.type
  const half = type === 'left' ? '_left' : type === 'right' ? '_right' : ''
  const x = half === '_left' ? 0 : 1
  const right = half === '_right' ? 16 : 15
  const latchX = half === '_left' ? 0 : half === '_right' ? 15 : 7
  const latchWidth = half ? 1 : 2
  const facing = chestFacings.indexOf(String(block.state?.facing ?? block.direction))
  const angle = (facing === -1 ? 2 : facing) * (Math.PI / 2)
  return {
    parts: [
      { kind: 'body', bounds: [x, 0, 1, right, 9, 15] },
      { kind: 'lid', bounds: [x, 9, 1, right, 14, 15] },
      { kind: 'latch', bounds: [latchX, 7, 15, latchX + latchWidth, 11, 16] }
    ],
    skin,
    half,
    angle
  }
}

/** Texture layout of the closed chest's three cuboids in the 64×64 entity skin. */
export function chestTextureUV(
  { bounds, kind }: ChestPart,
  axis: number,
  sign: number,
  modelX: number,
  modelY: number,
  modelZ: number,
  doubleSkin: boolean
): [number, number] {
  const [x, y, z, right, top, back] = bounds
  const latch = kind === 'latch'
  const body = kind === 'body'
  const width = latch ? (doubleSkin ? 1 : 2) : doubleSkin ? 15 : 14
  const depth = back - z
  const dx = ((modelX - x) * width) / (right - x)
  const dy = ((modelY - y) * (body ? 10 : top - y)) / (top - y)
  const dz = modelZ - z
  const row = body ? 19 : 0

  if (axis === 1) return [(depth + (sign > 0 ? width : 0) + dx) / 64, (row + depth - dz) / 64]
  const u =
    axis === 0
      ? sign < 0
        ? depth - dz
        : depth + width + dz
      : sign < 0
        ? depth + dx
        : 2 * (depth + width) - dx
  return [u / 64, (row + depth + dy) / 64]
}
