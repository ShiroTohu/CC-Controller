export interface CrossPlant {
  texture: string
  upperTexture?: string
  halfWidth: number
  height: number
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
  ['short_grass', { texture: 'minecraft:short_grass', halfWidth: 0.38, height: 0.65 }],
  [
    'tall_grass',
    {
      texture: 'minecraft:tall_grass_bottom',
      upperTexture: 'minecraft:tall_grass_top',
      halfWidth: 0.4,
      height: 1
    }
  ]
]
const byName = new Map<string, CrossPlant>()
for (const [name, model] of plants) {
  byName.set(name, model)
  byName.set(`minecraft:${name}`, model)
}

export function crossPlant(name: string): CrossPlant | undefined {
  return byName.get(name)
}
