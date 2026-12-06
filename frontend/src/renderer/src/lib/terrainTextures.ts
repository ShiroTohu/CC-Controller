import type { BlockData } from '../components/BlockData'

type Rgb = readonly [number, number, number]
const grass: Rgb = [0x91, 0xbd, 0x59]
const foliage: Rgb = [0x77, 0xab, 0x2f]
const tints = new Map<string, Rgb>([
  ...['water', 'water_still', 'water_flow'].map((id): [string, Rgb] => [id, [0x3f, 0x76, 0xe4]]),
  ...[
    'grass_block_top',
    'grass_block_side_overlay',
    'fern',
    'large_fern_bottom',
    'large_fern_top',
    'sugar_cane',
    'short_grass',
    'tall_grass_bottom',
    'tall_grass_top'
  ].map((id): [string, Rgb] => [id, grass]),
  ...['oak_leaves', 'jungle_leaves', 'acacia_leaves', 'dark_oak_leaves', 'vine'].map(
    (id): [string, Rgb] => [id, foliage]
  ),
  ['spruce_leaves', [0x61, 0x99, 0x61]],
  ['birch_leaves', [0x80, 0xa7, 0x55]],
  ['mangrove_leaves', [0x92, 0xc6, 0x48]]
])

/** Vanilla's oak/birch/etc. tiles are near-neutral, not strictly grayscale.
 * Tint neutral texels independently: jungle details and pre-colored pack art
 * must not prevent the rest of the foliage receiving its plains palette.
 * Cherry, pale oak and azalea are intentionally absent (authored colors).
 */
export function tintTerrainPixels(data: Uint8ClampedArray, texture: string): boolean {
  const tint = texture.startsWith('minecraft:') ? tints.get(texture.slice(10)) : undefined
  if (!tint) return false
  let changed = false
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue
    const channels = [data[i], data[i + 1], data[i + 2]]
    if (Math.max(...channels) - Math.min(...channels) > 8) continue
    for (let channel = 0; channel < 3; channel++) data[i + channel] *= tint[channel] / 255
    changed = true
  }
  return changed
}

const legacyTextures: Record<string, string> = {
  grass_path_top: 'dirt_path_top',
  grass_path_side: 'dirt_path_side',
  grass_top: 'grass_block_top',
  grass_side: 'grass_block_side',
  grass_side_overlay: 'grass_block_side_overlay',
  grass_side_snowed: 'grass_block_snow',
  grass: 'short_grass',
  web: 'cobweb',
  door_wood_lower: 'oak_door_bottom',
  door_wood_upper: 'oak_door_top',
  door_iron_lower: 'iron_door_bottom',
  door_iron_upper: 'iron_door_top',
  rail_normal: 'rail',
  rail_normal_turned: 'rail_corner',
  rail_golden: 'powered_rail',
  rail_golden_powered: 'powered_rail_on',
  rail_detector: 'detector_rail',
  rail_detector_powered: 'detector_rail_on',
  rail_activator: 'activator_rail',
  rail_activator_powered: 'activator_rail_on',
  tallgrass: 'short_grass',
  double_plant_grass_bottom: 'tall_grass_bottom',
  double_plant_grass_top: 'tall_grass_top',
  double_plant_fern_bottom: 'large_fern_bottom',
  double_plant_fern_top: 'large_fern_top',
  reeds: 'sugar_cane',
  torch_on: 'torch',
  redstone_torch_on: 'redstone_torch',
  stonebrick: 'stone_bricks',
  stonebrick_mossy: 'mossy_stone_bricks',
  brick: 'bricks',
  nether_brick: 'nether_bricks',
  red_nether_brick: 'red_nether_bricks',
  end_bricks: 'end_stone_bricks',
  quartz_block_lines: 'quartz_pillar',
  quartz_block_lines_top: 'quartz_pillar_top'
}
for (const [old, species] of [
  ['oak', 'oak'],
  ['spruce', 'spruce'],
  ['birch', 'birch'],
  ['jungle', 'jungle'],
  ['acacia', 'acacia'],
  ['big_oak', 'dark_oak']
]) {
  legacyTextures[`leaves_${old}`] = `${species}_leaves`
  legacyTextures[`log_${old}`] = `${species}_log`
  legacyTextures[`log_${old}_top`] = `${species}_log_top`
  legacyTextures[`planks_${old}`] = `${species}_planks`
}

export function canonicalTerrainTexture(id: string): string {
  if (!id.startsWith('minecraft:')) return id
  return `minecraft:${legacyTextures[id.slice(10)] ?? id.slice(10)}`
}

const woodSpecies = new Set([
  'oak',
  'spruce',
  'birch',
  'jungle',
  'acacia',
  'dark_oak',
  'mangrove',
  'cherry',
  'pale_oak',
  'bamboo',
  'crimson',
  'warped'
])
const materials: Record<string, string> = {
  brick: 'bricks',
  stone_brick: 'stone_bricks',
  mossy_stone_brick: 'mossy_stone_bricks',
  nether_brick: 'nether_bricks',
  red_nether_brick: 'red_nether_bricks',
  end_stone_brick: 'end_stone_bricks',
  prismarine_brick: 'prismarine_bricks',
  mud_brick: 'mud_bricks',
  tuff_brick: 'tuff_bricks',
  resin_brick: 'resin_bricks',
  quartz: 'quartz_block',
  purpur: 'purpur_block',
  petrified_oak: 'oak_planks',
  light_weighted: 'gold_block',
  heavy_weighted: 'iron_block'
}
const positiveSide = ['east', 'up', 'south']
const negativeSide = ['west', 'down', 'north']
const isTrue = (value: unknown): boolean => value === true || value === 'true'

/** Texture references from Java block models, not guesses from block IDs.
 * This is deliberately a small vanilla mapping, not a resource-pack model loader.
 */
export function terrainFaceTile(
  { tiles }: { tiles: ReadonlyMap<string, number> },
  { name, direction, state }: BlockData,
  axis: number,
  sign: number
): number {
  const id = name.includes(':') ? name : `minecraft:${name}`
  const namespace = id.slice(0, id.indexOf(':') + 1)
  let material = id.slice(namespace.length)
  const get = (name: string): number | undefined => tiles.get(namespace + name)
  if (namespace === 'minecraft:') {
    if (material === 'grass_path') material = 'dirt_path'
    if (material === 'hopper') {
      return (axis === 1 ? get(sign > 0 ? 'hopper_top' : 'hopper_inside') : undefined) ??
        get('hopper_outside') ?? get('hopper') ?? get('hopper_top') ?? 0
    }
    if (/^(?:(?:chipped|damaged)_)?anvil$/.test(material)) {
      return (axis === 1 && sign > 0 ? get(`${material}_top`) ?? get('anvil_top') : undefined) ??
        get(material) ?? get('anvil') ?? 0
    }
    if (material.startsWith('potted_')) return get(material) ?? get('flower_pot') ?? 0
    if (/^waxed_(?:(?:exposed|weathered|oxidized)_)?copper_lantern$/.test(material))
      return get(material) ?? get(material.slice(6)) ?? 0
    if (material === 'dirt_path' && axis === 1 && sign < 0) return get('dirt') ?? 0
    if (material === 'decorated_pot') {
      const part = axis === 1 ? 'base' : 'side'
      return (
        get(material) ?? get(`entity/decorated_pot/decorated_pot_${part}`) ?? get('terracotta') ?? 0
      )
    }
    if (material === 'bubble_column') material = 'water'
    if (material === 'water' || material === 'lava')
      return get(material) ?? get(`${material}_still`) ?? get(`${material}_flow`) ?? 0

    if (material.endsWith('_carpet')) {
      const wool = `${material.slice(0, -'_carpet'.length)}_wool`
      return get(material) ?? get(material === 'moss_carpet' ? 'moss_block' : wool) ?? 0
    }
    if (material.endsWith('_cauldron')) material = 'cauldron'
    if (material === 'sign' || material.endsWith('_sign')) {
      const wood = material.replace(/(?:^|_)(?:(?:wall_hanging|standing|wall|hanging)_)?sign$/, '')
      return get(`${wood || 'oak'}_planks`) ?? get(material) ?? 0
    }

    if (/^(?:(?:redstone|soul|copper)_)?(?:wall_)?torch$/.test(material)) {
      const torch = material.replace('wall_', '')
      const suffix =
        torch === 'redstone_torch' && (state?.lit === false || state?.lit === 'false') ? '_off' : ''
      return get(material + suffix) ?? get(torch + suffix) ?? 0
    }

    // Wood/hyphae models reference bark for BOTH end and side, even with axis.
    const bark = material.replace(/_wood$/, '_log').replace(/_hyphae$/, '_stem')
    if (bark !== material) return get(material) ?? get(bark) ?? 0

    const base = material.replace(
      /_(?:slab|stairs|button|pressure_plate|fence_gate|fence|wall|pane)$/,
      ''
    )
    if (base !== material) {
      // Let compatible packs supply a dedicated variant, otherwise use vanilla's model material.
      const own = get(material)
      if (own) return own
      if (base === 'smooth_stone')
        return get(axis === 1 ? 'smooth_stone' : 'smooth_stone_slab_side') ?? 0
      if (base === 'smooth_quartz') return get('quartz_block_bottom') ?? 0
      if (base === 'smooth_sandstone' || base === 'smooth_red_sandstone')
        return get(`${base.slice(7)}_top`) ?? 0
      if ((base === 'cut_sandstone' || base === 'cut_red_sandstone') && axis === 1)
        return get(`${base.slice(4)}_top`) ?? 0
      material = woodSpecies.has(base) ? `${base}_planks` : (materials[base] ?? base)
      material = material.replace(/^waxed_/, '')
      // Quartz slab/stair undersides use top, unlike a quartz block.
      if (base === 'quartz' && axis === 1) return get('quartz_block_top') ?? 0
    }
  }
  const tile = (suffix: string): number | undefined => get(material + suffix)
  if (material.endsWith('_door')) {
    const panel = tile(state?.half === 'upper' ? '_top' : '_bottom')
    if (panel) return panel
  }
  const face = (sign > 0 ? positiveSide : negativeSide)[axis]
  if ((state?.facing ?? direction) === face) {
    const front = (isTrue(state?.lit) ? tile('_front_on') : undefined) ?? tile('_front')
    if (front) return front
  }
  const pillarAxis = state?.axis
  if (pillarAxis === 'x' || pillarAxis === 'y' || pillarAxis === 'z') {
    if ('xyz'[axis] === pillarAxis) {
      const end = tile('_end') ?? tile('_top') ?? tile('_bottom')
      if (end) return end
    }
  } else if (axis === 1) {
    if (sign < 0 && ['grass_block', 'mycelium', 'podzol'].includes(material))
      return get('dirt') ?? 0
    const vertical = tile(sign > 0 ? '_top' : '_bottom') ?? tile('_end') ?? tile('_top')
    if (vertical) return vertical
  }
  if (material === 'grass_block' && axis !== 1 && isTrue(state?.snowy))
    return get('grass_block_snow') ?? tile('_side') ?? 0
  const own =
    tile('_side') ??
    (isTrue(state?.lit) ? tile('_on') : undefined) ??
    tile('') ??
    (namespace === 'minecraft:' && material === 'magma_block' ? get('magma') : undefined)
  if (own) return own
  // Preserve the generic variant fallback for non-vanilla namespaces too,
  // without applying Minecraft's species/material alias tables to them.
  const base = material.replace(/_(?:slab|stairs|fence_gate|fence|wall|pane)$/, '')
  if (base === material) return 0
  return (
    (axis === 1 ? get(`${base}_top`) : undefined) ??
    get(`${base}_side`) ??
    get(base) ??
    get(`${base}_planks`) ??
    0
  )
}
