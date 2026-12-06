import type { BlockData } from '../components/BlockData'
import type { Bounds } from './terrainBlockShapes'

export interface ChestPart {
  bounds: Bounds
  kind: 'body' | 'lid' | 'latch'
}

const chestSkins: Readonly<Record<string, string>> = {
  chest: 'normal',
  trapped_chest: 'trapped',
  ender_chest: 'ender'
}

const chestFacings = ['south', 'west', 'north', 'east']

const chestFaces = [
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 1],
  [2, -1],
  [2, 1]
] as const
const chestParts = ['body', 'lid', 'latch'] as const

export const chestFaceTileName = (
  skin: string,
  part: ChestPart['kind'],
  axis: number,
  sign: number
): string => `${skin}/${part}/${axis}/${sign}`

export function chestSkinFaces(
  skin: string
): { name: string; region: [number, number, number, number] }[] {
  const double = /_(?:left|right)$/.test(skin)
  return chestParts.flatMap((part) =>
    chestFaces.flatMap(([axis, sign]) => {
      if (
        (part === 'body' && axis === 1 && sign > 0) ||
        (part === 'lid' && axis === 1 && sign < 0) ||
        (part === 'latch' && axis === 2 && sign < 0)
      )
        return []
      return [
        {
          name: chestFaceTileName(skin, part, axis, sign),
          region: chestFaceRegion(part, axis, sign, double)
        }
      ]
    })
  )
}

export function chestFaceRegion(
  part: ChestPart['kind'],
  axis: number,
  sign: number,
  double: boolean
): [number, number, number, number] {
  const latch = part === 'latch'
  const body = part === 'body'
  const width = latch ? (double ? 1 : 2) : double ? 15 : 14
  const depth = latch ? 1 : 14
  const height = latch ? 4 : body ? 10 : 5
  const row = body ? 19 : 0
  if (axis === 1) return [depth + (sign > 0 ? width : 0), row, width, depth]
  if (axis === 0) return [sign < 0 ? 0 : depth + width, row + depth, depth, height]
  return [sign < 0 ? depth : 2 * depth + width, row + depth, width, height]
}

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
  const [x, y, z, right, , back] = bounds
  const latch = kind === 'latch'
  const width = latch ? (doubleSkin ? 1 : 2) : doubleSkin ? 15 : 14
  const depth = back - z
  const dx = ((modelX - x) * width) / (right - x)
  const dy = modelY - y
  const dz = modelZ - z
  const row = kind === 'body' ? 19 : 0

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
