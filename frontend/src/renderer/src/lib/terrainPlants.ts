import type { BlockData } from '../components/BlockData'

export interface CrossPlant {
  texture: string
  aliases?: string[]
  upperTexture?: string
  halfWidth: number
  height: number
  stages?: readonly number[]
  crop?: boolean
}

// Textured plants use the same crossed planes; the smaller dimensions are for
// flat colors or packs that do not provide the plant's silhouette.
const plants: [name: string, model: CrossPlant][] = [
  ['fern', { texture: 'minecraft:fern', halfWidth: 0.38, height: 0.75 }],
  [
    'large_fern',
    {
      texture: 'minecraft:large_fern_bottom',
      upperTexture: 'minecraft:large_fern_top',
      halfWidth: 0.45,
      height: 1
    }
  ],
  ['red_mushroom', { texture: 'minecraft:red_mushroom', halfWidth: 0.3, height: 0.44 }],
  ['brown_mushroom', { texture: 'minecraft:brown_mushroom', halfWidth: 0.33, height: 0.35 }],
  ['sugar_cane', { texture: 'minecraft:sugar_cane', halfWidth: 0.3, height: 1 }],
  [
    'short_grass',
    {
      texture: 'minecraft:short_grass',
      aliases: ['minecraft:grass', 'minecraft:tallgrass'],
      halfWidth: 0.38,
      height: 0.65
    }
  ],
  [
    'tall_grass',
    {
      texture: 'minecraft:tall_grass_bottom',
      upperTexture: 'minecraft:tall_grass_top',
      halfWidth: 0.4,
      height: 1
    }
  ],
  ['cobweb', { texture: 'minecraft:cobweb', aliases: ['minecraft:web'], halfWidth: 0.45, height: 1 }]
]
const grainStages = [0, 1, 2, 3, 4, 5, 6, 7]
const rootStages = [0, 0, 1, 1, 2, 2, 2, 3]
for (const [name, stages] of [
  ['wheat', grainStages],
  ['carrots', rootStages],
  ['potatoes', rootStages],
  ['beetroots', [0, 1, 2, 3]],
  ['nether_wart', [0, 1, 1, 2]],
  ['torchflower_crop', [0, 1]],
  ['sweet_berry_bush', [0, 1, 2, 3]]
] as const) {
  plants.push([
    name,
    { texture: `minecraft:${name}`, halfWidth: 0.38, height: 0.875, stages, crop: name !== 'sweet_berry_bush' }
  ])
}
for (const name of [
  'dandelion',
  'poppy',
  'blue_orchid',
  'allium',
  'azure_bluet',
  'red_tulip',
  'orange_tulip',
  'white_tulip',
  'pink_tulip',
  'oxeye_daisy',
  'cornflower',
  'lily_of_the_valley',
  'wither_rose',
  'torchflower'
])
  plants.push([name, { texture: `minecraft:${name}`, halfWidth: 0.3, height: 0.65 }])
for (const name of ['sunflower', 'lilac', 'rose_bush', 'peony', 'pitcher_plant']) {
  plants.push([
    name,
    {
      texture: `minecraft:${name}_bottom`,
      upperTexture: `minecraft:${name}_top`,
      halfWidth: 0.4,
      height: 1
    }
  ])
}
const byName = new Map<string, CrossPlant>()
for (const [name, model] of plants) {
  byName.set(name, model)
  byName.set(`minecraft:${name}`, model)
}
// Pre-1.20.3 grass was the small plant, not a grass block.
byName.set('grass', byName.get('short_grass')!)
byName.set('minecraft:grass', byName.get('short_grass')!)
byName.set('tallgrass', byName.get('short_grass')!)
byName.set('minecraft:tallgrass', byName.get('short_grass')!)
byName.set('yellow_flower', byName.get('dandelion')!)
byName.set('minecraft:yellow_flower', byName.get('dandelion')!)
byName.set('red_flower', byName.get('poppy')!)
byName.set('minecraft:red_flower', byName.get('poppy')!)

export function crossPlant(name: string): CrossPlant | undefined {
  return byName.get(name)
}

export function isCobweb(name: string): boolean {
  return name === 'minecraft:cobweb' || name === 'cobweb'
}

export function flowerPotPlant(name: string): string | undefined {
  return /^(?:minecraft:)?potted_(.+)$/.exec(name)?.[1]
}

export function isFlowerPot(name: string): boolean {
  return name === 'minecraft:flower_pot' || name === 'flower_pot' || !!flowerPotPlant(name)
}

/** Display-only fallback: never write an age or half into the observed block. */
export function plantTextureNames(block: BlockData, model: CrossPlant, upper: boolean): string[] {
  if (model.stages) {
    const age = model.stages[cropAge(block, model)]
    const mature = model.stages[model.stages.length - 1]
    return [
      ...new Set([
        `${model.texture}_stage${age}`,
        `${model.texture}_stage_${age}`,
        `${model.texture}_stage${mature}`,
        `${model.texture}_stage_${mature}`,
        model.texture
      ])
    ]
  }
  if (upper && model.upperTexture)
    return [
      model.upperTexture,
      ...legacyPlantTextures(model.upperTexture),
      model.texture,
      ...legacyPlantTextures(model.texture)
    ]
  return [model.texture, ...legacyPlantTextures(model.texture), ...(model.aliases ?? [])]
}

function legacyPlantTextures(texture: string): string[] {
  const legacy = texture
    .replace('tall_grass_', 'double_plant_grass_')
    .replace('large_fern_', 'double_plant_fern_')
    .replace('sunflower_', 'double_plant_sunflower_')
    .replace('lilac_', 'double_plant_syringa_')
    .replace('rose_bush_', 'double_plant_rose_')
    .replace('peony_', 'double_plant_paeonia_')
  if (texture === 'minecraft:dandelion')
    return ['minecraft:flower_dandelion', 'minecraft:yellow_flower']
  if (texture === 'minecraft:poppy') return ['minecraft:flower_rose', 'minecraft:red_flower']
  return legacy === texture ? [] : [legacy]
}

export function cropAge(block: BlockData, model: CrossPlant): number {
  const age = Number(block.state?.age)
  const maximum = (model.stages?.length ?? 1) - 1
  return Number.isInteger(age) && age >= 0 && age <= maximum ? age : maximum
}

/** Flat-color silhouettes should retain their recognizable botanical colors. */
export function terrainPlantColor(name: string): string | undefined {
  if (!crossPlant(name)) return undefined
  const id = name.slice(name.indexOf(':') + 1)
  if (id === 'wheat') return '#c3ad45'
  if (id === 'cobweb') return '#e4e5df'
  if (id === 'nether_wart') return '#a52935'
  if (['red_mushroom', 'poppy', 'red_flower', 'red_tulip', 'rose_bush'].includes(id))
    return '#d63c38'
  if (id === 'brown_mushroom') return '#987450'
  if (['dandelion', 'yellow_flower', 'sunflower'].includes(id)) return '#f4cb35'
  if (['blue_orchid', 'cornflower'].includes(id)) return '#5097da'
  if (['allium', 'lilac'].includes(id)) return '#b574c7'
  if (['pink_tulip', 'peony'].includes(id)) return '#e89ab5'
  if (['white_tulip', 'oxeye_daisy', 'azure_bluet', 'lily_of_the_valley'].includes(id))
    return '#eee9da'
  if (id === 'wither_rose') return '#51423e'
  if (['orange_tulip', 'torchflower'].includes(id)) return '#ed8c32'
  return '#79aa3b'
}
