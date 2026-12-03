import assert from 'node:assert/strict'
import test from 'node:test'
import { filterBlockTypes, worldBlockTypes, sortBlockTypes } from '../../frontend/src/renderer/src/lib/blockTypeFilter.ts'
import { meshTerrain, terrainChunks } from '../../frontend/src/renderer/src/lib/terrainMeshing.ts'

const blocks = [
  { name: 'minecraft:stone', x: 0, y: 63, z: 0 },
  { name: 'minecraft:dirt', x: 0, y: 63, z: 1 },
  { name: 'minecraft:stone', x: 1, y: 63, z: 0 }
]
test('block type sorting supports both count and name directions, stable alphabetic ties, without mutation', () => {
  const types = [['mod:zinc', 2], ['minecraft:stone', 5], ['minecraft:dirt', 2], ['mod:absent', 0]]
  const original = structuredClone(types)
  const names = mode => sortBlockTypes(types, mode).map(([name]) => name)
  assert.deepEqual(names('count-desc'), ['minecraft:stone', 'minecraft:dirt', 'mod:zinc', 'mod:absent'])
  assert.deepEqual(names('count-asc'), ['mod:absent', 'minecraft:dirt', 'mod:zinc', 'minecraft:stone'])
  assert.deepEqual(names('name-asc'), ['minecraft:dirt', 'minecraft:stone', 'mod:absent', 'mod:zinc'])
  assert.deepEqual(names('name-desc'), ['mod:zinc', 'mod:absent', 'minecraft:stone', 'minecraft:dirt'])
  assert.deepEqual(types, original)
})
test('no selected block types preserves the complete fully opaque world', () => {
  const result = filterBlockTypes(blocks, [])
  assert.equal(result.solid, blocks)
  assert.deepEqual(result.faded, [])
})
test('selected block types split terrain without mutation, duplicates, or lost cells', () => {
  const result = filterBlockTypes(blocks, ['minecraft:stone'])
  assert.deepEqual(result.solid, [blocks[0], blocks[2]])
  assert.deepEqual(result.faded, [blocks[1]])
  assert.equal(blocks.length, 3)
  assert.equal(new Set([...result.solid, ...result.faded]).size, 3)
  assert.deepEqual(filterBlockTypes(blocks, ['missing:type']).faded, blocks)
  assert.deepEqual(filterBlockTypes(blocks, ['minecraft:stone', 'minecraft:dirt']).faded, [])
})
test('world block types are sorted, counted, and keep vanished selections available to clear', () => {
  assert.deepEqual(worldBlockTypes(blocks, ['missing:type']), [
    ['minecraft:dirt', 1], ['minecraft:stone', 2], ['missing:type', 0]
  ])
  assert.deepEqual(worldBlockTypes([]), [])
  assert.deepEqual(worldBlockTypes([...blocks, { name: 'mod:ore', x: -1, y: 1, z: -1 }]).at(-1), ['mod:ore', 1])
})

test('filter exposes selected faces previously hidden behind faded neighbors across chunk borders', () => {
  const adjacent = [{name:'minecraft:stone',x:15,y:63,z:0},{name:'minecraft:dirt',x:16,y:63,z:0}]
  const quadCount = (cells) => [...terrainChunks(cells).values()].reduce((total, chunk) => total + meshTerrain(chunk).materials.length, 0)
  assert.equal(quadCount(adjacent),10)
  const {solid, faded} = filterBlockTypes(adjacent,['minecraft:stone'])
  assert.equal(quadCount(solid),6,'Selected block gains the face behind the faded block')
  assert.equal(quadCount(faded),6)
  assert.equal(quadCount(filterBlockTypes(adjacent,[]).solid),10,'Clearing restores ordinary neighbor culling')
})
