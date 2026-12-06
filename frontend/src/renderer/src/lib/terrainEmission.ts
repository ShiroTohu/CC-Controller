import type { BlockData } from '../components/BlockData'
import { blockStateFlag } from './blockState.ts'

export const MAX_BLOCK_LIGHT = 15

const fixedLight = new Map<string, number>([
  ...[
    'lava',
    'lava_cauldron',
    'fire',
    'glowstone',
    'jack_o_lantern',
    'sea_lantern',
    'lantern',
    'shroomlight',
    'beacon',
    'conduit',
    'end_portal',
    'end_gateway',
    'ochre_froglight',
    'verdant_froglight',
    'pearlescent_froglight',
    'redstone_lamp_on',
    'lit_redstone_lamp'
  ].map((name) => [name, 15] as const),
  ...['torch', 'wall_torch', 'copper_torch', 'copper_wall_torch', 'end_rod'].map(
    (name) => [name, 14] as const
  ),
  ...['soul_torch', 'soul_wall_torch', 'soul_fire', 'soul_lantern', 'crying_obsidian'].map(
    (name) => [name, 10] as const
  ),
  ...['ender_chest', 'enchanting_table', 'glow_lichen'].map((name) => [name, 7] as const),
  ...[
    'brown_mushroom',
    'brewing_stand',
    'dragon_egg',
    'end_portal_frame',
    'small_amethyst_bud',
    'sculk_sensor',
    'calibrated_sculk_sensor'
  ].map((name) => [name, 1] as const),
  ['nether_portal', 11],
  ['lit_furnace', 13],
  ['sculk_catalyst', 6],
  ['amethyst_cluster', 5],
  ['large_amethyst_bud', 4],
  ['magma_block', 3],
  ['magma', 3],
  ['medium_amethyst_bud', 2],
  ['firefly_bush', 2],
  ['torch_on', 14],
  ['redstone_torch_on', 7],
  ['lit_redstone_ore', 9]
])

const copperBulbs = new Map([
  ['copper_bulb', 15],
  ['exposed_copper_bulb', 12],
  ['weathered_copper_bulb', 8],
  ['oxidized_copper_bulb', 4]
])

function level(value: unknown, minimum: number, maximum: number, fallback: number): number {
  const number = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN
  return Number.isInteger(number) && number >= minimum && number <= maximum ? number : fallback
}

/** Java block-light levels. Missing properties use the block's placement default. */
export function terrainBlockEmission({ name, state }: BlockData): number {
  if (name.includes(':') && !name.startsWith('minecraft:'))
    return level(state?.light_level ?? state?.luminance, 0, MAX_BLOCK_LIGHT, 0)
  const id = name.replace(/^minecraft:/, '').replace(/^waxed_/, '')
  const fixed = fixedLight.get(id)
  if (fixed !== undefined) return fixed
  if (/^(?:(?:exposed|weathered|oxidized)_)?copper_lantern$/.test(id)) return 15
  const lit = blockStateFlag(state?.lit)
  if (id === 'redstone_torch' || id === 'redstone_wall_torch') return lit === false ? 0 : 7
  if (id === 'campfire' || id === 'soul_campfire')
    return lit === false ? 0 : id === 'campfire' ? 15 : 10
  if (id === 'light') return level(state?.level, 0, MAX_BLOCK_LIGHT, MAX_BLOCK_LIGHT)
  if (id === 'respawn_anchor') return Math.floor((level(state?.charges, 0, 4, 0) * 15) / 4)
  if (id === 'sea_pickle')
    return blockStateFlag(state?.waterlogged) === false ? 0 : level(state?.pickles, 1, 4, 1) * 3 + 3
  if (id === 'cave_vines' || id === 'cave_vines_plant')
    return blockStateFlag(state?.berries) ? 14 : 0
  if (id === 'vault') return state?.vault_state && state.vault_state !== 'inactive' ? 12 : 6
  if (!lit) return 0
  if (id === 'furnace' || id === 'blast_furnace' || id === 'smoker') return 13
  if (id === 'redstone_lamp') return 15
  if (id === 'redstone_ore' || id === 'deepslate_redstone_ore') return 9
  if (id === 'candle' || id.endsWith('_candle')) return level(state?.candles, 1, 4, 1) * 3
  if (id === 'candle_cake' || id.endsWith('_candle_cake')) return 3
  return copperBulbs.get(id) ?? 0
}
