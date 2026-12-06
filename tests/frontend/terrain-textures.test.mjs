import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canonicalTerrainTexture,
  terrainFaceTile,
  tintTerrainPixels
} from '../../frontend/src/renderer/src/lib/terrainTextures.ts'

// Model references and neutral RGB samples checked against Mojang Java 26.3
// client.jar SHA-1 e877b6a07acd633fb3bb475002175cec036e7b87 (no game art bundled).
const atlas = (...names) => ({
  tiles: new Map(names.map((name, i) => [`minecraft:${name}`, i + 1]))
})
const block = (name, state) => ({
  name,
  state,
  direction: null,
  x: 0,
  y: 0,
  z: 0
})
const faces = (pack, name, state) =>
  [0, 1, 2].flatMap((axis) =>
    [-1, 1].map((sign) => terrainFaceTile(pack, block(name, state), axis, sign))
  )

test('dirt paths use dirt on the underside and decorated pots resolve the entity tiles', () => {
  const pack = atlas('dirt', 'dirt_path_side', 'dirt_path_top',
    'entity/decorated_pot/decorated_pot_side', 'entity/decorated_pot/decorated_pot_base')
  assert.deepEqual(faces(pack, 'dirt_path'), [2, 2, 1, 3, 2, 2])
  assert.deepEqual(faces(pack, 'grass_path'), [2, 2, 1, 3, 2, 2])
  assert.equal(canonicalTerrainTexture('minecraft:grass_path_side'), 'minecraft:dirt_path_side')
  assert.deepEqual(faces(pack, 'decorated_pot'), [4, 4, 5, 5, 4, 4])
})

test('carpets, signs and filled cauldrons use their vanilla block materials', () => {
  const pack = atlas('red_wool', 'moss_block', 'pale_moss_carpet', 'oak_planks',
    'cauldron_side', 'cauldron_bottom', 'cauldron_top')
  assert.deepEqual(faces(pack, 'red_carpet'), Array(6).fill(1))
  assert.deepEqual(faces(pack, 'moss_carpet'), Array(6).fill(2))
  assert.deepEqual(faces(pack, 'pale_moss_carpet'), Array(6).fill(3))
  assert.deepEqual(faces(pack, 'oak_wall_hanging_sign'), Array(6).fill(4))
  assert.deepEqual(faces(pack, 'wall_sign'), Array(6).fill(4))
  assert.deepEqual(faces(pack, 'water_cauldron'), [5, 5, 6, 7, 5, 5])
})

test('vanilla near-neutral foliage receives species plains tints without changing alpha', () => {
  for (const [species, tint] of [
    ['oak', [119, 171, 47]],
    ['jungle', [119, 171, 47]],
    ['acacia', [119, 171, 47]],
    ['dark_oak', [119, 171, 47]],
    ['spruce', [97, 153, 97]],
    ['birch', [128, 167, 85]],
    ['mangrove', [146, 198, 72]]
  ]) {
    const pixels = new Uint8ClampedArray([185, 188, 185, 255, 104, 100, 104, 128, 9, 8, 7, 0])
    assert.equal(tintTerrainPixels(pixels, `minecraft:${species}_leaves`), true)
    const expected = new Uint8ClampedArray([
      (185 * tint[0]) / 255,
      (188 * tint[1]) / 255,
      (185 * tint[2]) / 255,
      255,
      (104 * tint[0]) / 255,
      (100 * tint[1]) / 255,
      (104 * tint[2]) / 255,
      128,
      9,
      8,
      7,
      0
    ])
    assert.deepEqual(pixels, expected, species)
  }
})

test('authored foliage colors and colored details survive, including un-tinted species', () => {
  for (const name of [
    'cherry_leaves',
    'pale_oak_leaves',
    'azalea_leaves',
    'flowering_azalea_leaves'
  ]) {
    const pixels = new Uint8ClampedArray([183, 185, 183, 255, 245, 218, 239, 255])
    const before = pixels.slice()
    assert.equal(tintTerrainPixels(pixels, `minecraft:${name}`), false)
    assert.deepEqual(pixels, before)
  }
  const pixels = new Uint8ClampedArray([183, 185, 183, 255, 236, 220, 165, 255, 0, 255, 0, 128])
  tintTerrainPixels(pixels, 'minecraft:jungle_leaves')
  assert.ok(pixels[1] > pixels[0])
  assert.deepEqual([...pixels.slice(4)], [236, 220, 165, 255, 0, 255, 0, 128])
  const authored = new Uint8ClampedArray([0, 255, 0, 255])
  assert.equal(tintTerrainPixels(authored, 'minecraft:oak_leaves'), false)
  assert.deepEqual([...authored], [0, 255, 0, 255])
})

test('grass overlay/top/plants and water use plains colors, never dirt or custom namespaces', () => {
  for (const name of ['grass_block_top', 'grass_block_side_overlay', 'short_grass', 'fern']) {
    const pixel = new Uint8ClampedArray([255, 255, 255, 128])
    tintTerrainPixels(pixel, `minecraft:${name}`)
    assert.deepEqual([...pixel], [145, 189, 89, 128])
  }
  for (const name of ['minecraft:grass_block_side', 'minecraft:dirt', 'custom:oak_leaves']) {
    assert.equal(tintTerrainPixels(new Uint8ClampedArray([255, 255, 255, 255]), name), false)
  }
})

test('legacy texture aliases cover leaves, logs, grass and standing torch IDs', () => {
  for (const [old, current] of [
    ['leaves_big_oak', 'dark_oak_leaves'],
    ['log_oak', 'oak_log'],
    ['log_spruce_top', 'spruce_log_top'],
    ['planks_birch', 'birch_planks'],
    ['grass_top', 'grass_block_top'],
    ['grass_side_overlay', 'grass_block_side_overlay'],
    ['grass', 'short_grass'],
    ['tallgrass', 'short_grass'],
    ['double_plant_grass_top', 'tall_grass_top'],
    ['torch_on', 'torch']
  ])
    assert.equal(canonicalTerrainTexture(`minecraft:${old}`), `minecraft:${current}`)
  assert.equal(canonicalTerrainTexture('custom:grass'), 'custom:grass')
})

test('wood and stripped wood use all-bark, never log ends, on every recorded axis', () => {
  for (const species of [
    'oak',
    'spruce',
    'birch',
    'jungle',
    'acacia',
    'dark_oak',
    'mangrove',
    'cherry',
    'pale_oak'
  ]) {
    for (const prefix of ['', 'stripped_']) {
      const name = `${prefix}${species}`
      const pack = atlas(`${name}_log`, `${name}_log_top`)
      for (const axis of ['x', 'y', 'z', undefined])
        assert.deepEqual(faces(pack, `${name}_wood`, { axis }), Array(6).fill(1))
    }
  }
  for (const species of ['crimson', 'warped']) {
    for (const prefix of ['', 'stripped_']) {
      const name = `${prefix}${species}`
      const pack = atlas(`${name}_stem`, `${name}_stem_top`)
      assert.deepEqual(faces(pack, `${name}_hyphae`, { axis: 'x' }), Array(6).fill(1))
    }
  }
})

test('logs, stripped logs and stems put both ends on the recorded axis, defaulting to y', () => {
  for (const name of [
    'oak_log',
    'spruce_log',
    'stripped_birch_log',
    'crimson_stem',
    'stripped_warped_stem'
  ]) {
    const pack = atlas(name, `${name}_top`)
    for (const axis of ['x', 'y', 'z']) {
      const expected = Array(6).fill(1)
      expected['xyz'.indexOf(axis) * 2] = expected['xyz'.indexOf(axis) * 2 + 1] = 2
      assert.deepEqual(faces(pack, name, { axis }), expected)
    }
    assert.deepEqual(faces(pack, name), [1, 1, 2, 2, 1, 1])
  }
})

test('slabs, stairs, buttons and plates follow vanilla material references', () => {
  for (const [name, texture] of [
    ['oak_slab', 'oak_planks'],
    ['spruce_stairs', 'spruce_planks'],
    ['bamboo_button', 'bamboo_planks'],
    ['crimson_pressure_plate', 'crimson_planks'],
    ['stone_button', 'stone'],
    ['polished_blackstone_pressure_plate', 'polished_blackstone'],
    ['light_weighted_pressure_plate', 'gold_block'],
    ['heavy_weighted_pressure_plate', 'iron_block'],
    ['brick_slab', 'bricks'],
    ['stone_brick_stairs', 'stone_bricks'],
    ['nether_brick_slab', 'nether_bricks'],
    ['red_nether_brick_stairs', 'red_nether_bricks'],
    ['end_stone_brick_slab', 'end_stone_bricks'],
    ['prismarine_brick_slab', 'prismarine_bricks'],
    ['mud_brick_slab', 'mud_bricks'],
    ['tuff_brick_stairs', 'tuff_bricks'],
    ['resin_brick_stairs', 'resin_bricks'],
    ['purpur_slab', 'purpur_block'],
    ['petrified_oak_slab', 'oak_planks'],
    ['waxed_oxidized_cut_copper_stairs', 'oxidized_cut_copper'],
    ['smooth_sandstone_slab', 'sandstone_top'],
    ['smooth_red_sandstone_stairs', 'red_sandstone_top'],
    ['smooth_quartz_slab', 'quartz_block_bottom']
  ])
    assert.deepEqual(faces(atlas(texture), name), Array(6).fill(1), name)
  assert.deepEqual(
    faces(atlas('smooth_stone', 'smooth_stone_slab_side'), 'smooth_stone_slab'),
    [2, 2, 1, 1, 2, 2]
  )
  assert.deepEqual(
    faces(atlas('quartz_block_top', 'quartz_block_side', 'quartz_block_bottom'), 'quartz_stairs'),
    [2, 2, 1, 1, 2, 2]
  )
  assert.deepEqual(
    faces(atlas('sandstone', 'sandstone_top', 'sandstone_bottom'), 'sandstone_slab'),
    [1, 1, 3, 2, 1, 1]
  )
  assert.deepEqual(
    faces(atlas('cut_sandstone', 'sandstone_top'), 'cut_sandstone_slab'),
    [1, 1, 2, 2, 1, 1]
  )
  assert.deepEqual(
    faces(atlas('cut_red_sandstone', 'red_sandstone_top'), 'cut_red_sandstone_slab'),
    [1, 1, 2, 2, 1, 1]
  )
})

test('standing/wall torches share their model texture and redstone respects lit=false', () => {
  const pack = atlas('torch', 'soul_torch', 'redstone_torch', 'redstone_torch_off')
  for (const [name, tile] of [
    ['torch', 1],
    ['wall_torch', 1],
    ['soul_torch', 2],
    ['soul_wall_torch', 2],
    ['redstone_torch', 3],
    ['redstone_wall_torch', 3]
  ])
    assert.deepEqual(faces(pack, name), Array(6).fill(tile))
  for (const name of ['redstone_torch', 'redstone_wall_torch']) {
    for (const lit of [false, 'false'])
      assert.deepEqual(faces(pack, name, { lit }), Array(6).fill(4))
    for (const lit of [true, 'true']) assert.deepEqual(faces(pack, name, { lit }), Array(6).fill(3))
  }
  assert.deepEqual(
    faces(atlas('redstone_torch'), 'redstone_wall_torch', { lit: false }),
    Array(6).fill(0)
  )
})

test('grass sides stay separate from top/bottom and snowy sides bypass the overlay', () => {
  const pack = atlas('grass_block_side', 'grass_block_top', 'dirt', 'grass_block_snow')
  assert.deepEqual(faces(pack, 'grass_block'), [1, 1, 3, 2, 1, 1])
  assert.deepEqual(faces(pack, 'grass_block', { snowy: true }), [4, 4, 3, 2, 4, 4])
})

test('pack-provided block-specific textures win over model-family fallbacks', () => {
  const pack = atlas(
    'oak_wood',
    'oak_log',
    'spruce_slab',
    'spruce_planks',
    'wall_torch',
    'torch',
    'redstone_wall_torch_off',
    'redstone_torch_off',
    'magma_block',
    'magma'
  )
  assert.deepEqual(faces(pack, 'oak_wood'), Array(6).fill(1))
  assert.deepEqual(faces(pack, 'spruce_slab'), Array(6).fill(3))
  assert.deepEqual(faces(pack, 'wall_torch'), Array(6).fill(5))
  assert.deepEqual(faces(pack, 'redstone_wall_torch', { lit: false }), Array(6).fill(7))
  assert.deepEqual(faces(pack, 'magma_block'), Array(6).fill(9))
})

test('front state, door halves, fluids, missing IDs and namespaces retain fallback behavior', () => {
  const pack = atlas(
    'furnace_side',
    'furnace_front',
    'furnace_front_on',
    'furnace_top',
    'oak_door_top',
    'oak_door_bottom',
    'water_still',
    'magma'
  )
  assert.equal(terrainFaceTile(pack, block('furnace', { facing: 'east', lit: true }), 0, 1), 3)
  assert.equal(terrainFaceTile(pack, block('oak_door', { half: 'upper' }), 0, 1), 5)
  assert.deepEqual(faces(pack, 'bubble_column'), Array(6).fill(7))
  assert.deepEqual(faces(pack, 'magma_block'), Array(6).fill(8))
  assert.deepEqual(faces(pack, 'missing'), Array(6).fill(0))
  assert.deepEqual(faces(pack, 'custom:oak_wood'), Array(6).fill(0))
})
