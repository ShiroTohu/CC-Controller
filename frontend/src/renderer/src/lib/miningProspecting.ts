import type { MinePoint } from './mineSelection'

export const DEFAULT_PROSPECTING_RADIUS = 8
export const MAX_PROSPECTING_RADIUS = 16
export const PROSPECTING_ORES = [
  ...['coal', 'iron', 'copper', 'gold', 'redstone', 'emerald', 'lapis', 'diamond'].flatMap(
    (ore) => [`minecraft:${ore}_ore`, `minecraft:deepslate_${ore}_ore`]
  ),
  'minecraft:nether_gold_ore',
  'minecraft:nether_quartz_ore',
  'minecraft:ancient_debris'
]

export interface ProspectingConfirmation {
  kind: 'prospecting'
  computer_id: number
  expected_home: MinePoint
  deposit_point?: MinePoint
  y: number
  radius: number
  ore_types: string[]
}

export function prospectingError(
  y: number,
  radius: number,
  oreTypes: readonly string[],
  home?: MinePoint
): string {
  if (!Number.isInteger(y) || y < -64 || y > 319)
    return 'Choose an exact integer Y from -64 to 319.'
  if (!Number.isInteger(radius) || radius < 1 || radius > MAX_PROSPECTING_RADIUS)
    return `Choose an integer radius from 1 to ${MAX_PROSPECTING_RADIUS}.`
  if (!oreTypes.length || oreTypes.some((ore) => !PROSPECTING_ORES.includes(ore)))
    return 'Select at least one supported ore block type.'
  if (home && (Math.abs(home.x) + radius > 30_000_000 || Math.abs(home.z) + radius > 30_000_000))
    return 'The search radius would cross the world boundary.'
  return ''
}
