import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyMineBrush,
  assessMineSelection,
  cubeBoundsError,
  cubePolicyError,
  cubeSize,
  emptyMineSelection,
  newMineCuboid
} from '../../frontend/src/renderer/src/lib/mineSelection.ts'

const point = (x, y = 63, z = -1) => ({ x, y, z })
const block = (x, name) => ({ ...point(x), name, direction: null })
const cube = (x1, x2, block_types = null) => ({
  lower: point(x1),
  upper: point(x2),
  block_types
})

test('previews are block-aligned and have inclusive, independently measured axes', () => {
  const box = newMineCuboid(point(-0.8, 319))
  assert.deepEqual(box.lower, point(-2, 317, -2))
  assert.deepEqual(box.upper, point(0, 319, 0))
  assert.equal(cubeSize(box, 'y'), 3)
  assert.equal(cubeBoundsError(box), '')
  assert.notEqual(cubeBoundsError(cube(2, 1)), '')
  assert.notEqual(cubeBoundsError(cube(0, 16_384)), '')
  assert.notEqual(cubePolicyError(cube(0, 0, [])), '')
  assert.equal(cubePolicyError(cube(0, 0, ['mod:ore/a'])), '')
})

test('coverage deduplicates overlaps and evaluates each cube policy separately', () => {
  const selection = {
    ...emptyMineSelection,
    cuboids: [cube(-3, -1, ['minecraft:stone']), cube(-2, 0, ['minecraft:dirt'])],
    painted: [{ ...point(-3), block_type: 'minecraft:stone' }],
    keep: [point(-1)]
  }
  const blocks = [
    block(-3, 'minecraft:stone'),
    block(-2, 'minecraft:dirt'),
    block(-1, 'minecraft:stone')
  ]
  assert.deepEqual(assessMineSelection(selection, blocks), {
    error: '',
    volume: 4,
    mapped: 2,
    unmapped: 1
  })
  assert.match(
    assessMineSelection(
      { ...emptyMineSelection, cuboids: [cube(0, 10_000), cube(50_000, 60_000)] },
      []
    ).error,
    /Combined cubes/
  )
})

test('paint preserves sampled type, Keep overrides inclusion, and erasing Keep restores paint', () => {
  const picked = block(-9, 'mod:ore')
  let { selection } = applyMineBrush(emptyMineSelection, 'paint', picked)
  assert.deepEqual(selection.painted, [{ ...point(-9), block_type: 'mod:ore' }])
  assert.equal(assessMineSelection(selection, [picked]).mapped, 1)
  assert.equal(assessMineSelection(selection, [block(-9, 'minecraft:stone')]).mapped, 0)
  ;({ selection } = applyMineBrush(selection, 'keep', picked))
  assert.match(assessMineSelection(selection, [picked]).error, /isn’t kept/)
  ;({ selection } = applyMineBrush(selection, 'keep', picked))
  assert.equal(selection.keep.length, 0)
  ;({ selection } = applyMineBrush(selection, 'paint', picked))
  assert.equal(selection.painted.length, 0)
})
