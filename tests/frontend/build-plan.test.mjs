import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAdjacent, editBuild, validBuildPoint } from '../../frontend/src/renderer/src/lib/buildPlan.ts'

test('exact face adjacency, including negative merged terrain cells', () => {
  assert.deepEqual(buildAdjacent({ x: -19, y: 64, z: -1 }, { x: -1, y: 0, z: 0 }),
    { x: -20, y: 64, z: -1 })
  assert.deepEqual(buildAdjacent({ x: 0, y: 64, z: 0 }, { x: 0, y: 1, z: 0 }),
    { x: 0, y: 65, z: 0 })
  assert.equal(buildAdjacent({ x: 0, y: 319, z: 0 }, { x: 0, y: 1, z: 0 }), null)
  assert.equal(buildAdjacent({ x: 0, y: 64, z: 0 }, { x: 0, y: 0, z: 0 }), null)
})

test('practical editing replaces holograms, erases exactly, and bounds plans', () => {
  const point = { x: -2, y: 63, z: 4 }
  const first = editBuild([], point, 'minecraft:stone')
  const replaced = editBuild(first, point, 'minecraft:glass')
  assert.equal(first[0].block_type, 'minecraft:stone')
  assert.equal(replaced.length, 1)
  assert.equal(replaced[0].block_type, 'minecraft:glass')
  assert.deepEqual(editBuild(replaced, point), [])
  assert.equal(validBuildPoint({ ...point, y: 1.5 }), false)
  const full = Array.from({ length: 256 }, (_, x) => ({ x, y: 64, z: 0, block_type: 'minecraft:stone' }))
  assert.equal(editBuild(full, { x: 300, y: 64, z: 0 }, 'minecraft:stone').length, 256)
})
