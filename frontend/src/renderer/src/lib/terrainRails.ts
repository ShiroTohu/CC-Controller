import type { BlockData } from '../components/BlockData'
import { blockStateFlag, effectiveBlockState } from './blockState.ts'

const directions = ['north', 'east', 'south', 'west'] as const
const offsets = [[0, -1], [1, 0], [0, 1], [-1, 0]]
const straight = ['north_south', 'east_west'] as const
const corners = ['south_east', 'south_west', 'north_west', 'north_east'] as const
const slopes = directions.map((direction) => `ascending_${direction}`)
const railNames = /^(?:minecraft:)?(?:rail|powered_rail|detector_rail|activator_rail)$/

export function isTerrainRail(name: string): boolean {
  return name.endsWith('rail') && railNames.test(name)
}

function recordedShape(block: BlockData): string | undefined {
  const shape = effectiveBlockState(block)?.shape
  return typeof shape === 'string' &&
    ([...straight, ...slopes].includes(shape) ||
      (/^(?:minecraft:)?rail$/.test(block.name) && corners.some((corner) => corner === shape)))
    ? shape
    : undefined
}

function inferredShape(
  block: BlockData,
  at: (x: number, y: number, z: number) => BlockData | null | undefined
): string {
  const connections = offsets.map(([dx, dz], side) => {
    const opposite = directions[(side + 2) % 4]
    for (const dy of [0, 1, -1]) {
      const rail = at(block.x + dx, block.y + dy, block.z + dz)
      if (!rail || !isTerrainRail(rail.name)) continue
      const shape = recordedShape(rail)
      if (shape?.startsWith('ascending_')) {
        const uphill = slopes.indexOf(shape)
        if (uphill % 2 !== side % 2) continue
        if (dy > 0 && uphill === (side + 2) % 4) continue
        if (dy < 0 && uphill !== (side + 2) % 4) continue
      } else if (shape && (dy < 0 || !shape.includes(opposite))) continue
      return dy
    }
    return undefined
  })
  const linked = connections.flatMap((height, side) => height === undefined ? [] : [side])
  const uphill = linked.filter((side) => connections[side] === 1)
  if (uphill.length === 1 && linked.every((side) => side % 2 === uphill[0] % 2))
    return slopes[uphill[0]]
  if (linked.length === 2 && linked[0] % 2 !== linked[1] % 2 && /^(?:minecraft:)?rail$/.test(block.name)) {
    const [a, b] = linked.map((side) => directions[side])
    return corners.find((corner) => corner.includes(a) && corner.includes(b)) ?? straight[0]
  }
  if (linked.length && linked.every((side) => side % 2 === linked[0] % 2))
    return straight[linked[0] % 2]
  return straight[Number(block.direction === 'east' || block.direction === 'west')]
}

export function terrainRail(
  block: BlockData,
  at: Parameters<typeof inferredShape>[1]
): { texture: string; alternate: string; angle: number; raised: boolean; corner: boolean } {
  const shape = recordedShape(block) ?? inferredShape(block, at)
  const corner = corners.findIndex((entry) => entry === shape)
  const slope = slopes.indexOf(shape)
  const name = block.name.replace(/^minecraft:/, '')
  const powered = blockStateFlag(effectiveBlockState(block)?.powered) === true
  return {
    texture: `minecraft:${corner >= 0 ? 'rail_corner' : name !== 'rail' && powered ? `${name}_on` : name}`,
    alternate: corner >= 0 ? 'minecraft:rail' : `minecraft:${name}`,
    angle: (corner >= 0 ? corner : slope >= 0 ? slope : Number(shape === straight[1])) * (Math.PI / 2),
    raised: slope >= 0,
    corner: corner >= 0
  }
}
