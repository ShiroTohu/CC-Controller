import assert from 'node:assert/strict'
import test from 'node:test'
import { BlockEdits, blockIndex, indexedBlock } from '../../frontend/src/renderer/src/lib/blockStore.ts'
import { filterBlockTypes, worldBlockTypes, sortBlockTypes, terrainTypeFilter } from '../../frontend/src/renderer/src/lib/blockTypeFilter.ts'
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

test('changing manual occlusion repartitions only affected terrain sections', () => {
  const stone = { name: 'minecraft:stone', x: -1, y: 63, z: 0 }
  const adjacent = { ...stone, x: 0 }
  const distant = { ...stone, x: 64 }
  const dirt = { ...distant, x: 65, name: 'minecraft:dirt' }
  const edits = new BlockEdits(blockIndex([]))
  edits.replaceChunk('-1,3,0', [stone])
  edits.replaceChunk('0,3,0', [adjacent])
  edits.replaceChunk('4,3,0', [distant, dirt])
  const world = edits.commit()
  const split = terrainTypeFilter(['minecraft:stone'])

  const first = split(world, new Set(['-1,63,0']))
  const before = terrainChunks(first.solid)
  assert.equal(split(world, new Set(['-1,63,0'])).solid, first.solid)
  const next = split(world, new Set(['0,63,0']))
  assert.deepEqual([...next.solid.changed].sort(), ['-1,3,0', '0,3,0'])
  assert.equal(next.solid.parentVersion, first.solid.version)
  assert.equal(terrainChunks(next.solid, before).get('4,3,0'), before.get('4,3,0'))
  assert.equal(indexedBlock(first.faded, stone)?.name, stone.name)
  assert.equal(indexedBlock(next.faded, stone), undefined)
  assert.equal(indexedBlock(next.solid, stone)?.name, stone.name)
  assert.equal(indexedBlock(next.faded, adjacent)?.name, adjacent.name)
  assert.equal(indexedBlock(next.faded, dirt)?.name, dirt.name)
  assert.equal(next.solid.size + next.faded.size, world.size)

  const update = new BlockEdits(world)
  update.delete(adjacent)
  const cleared = split(update.commit())
  assert.equal(indexedBlock(cleared.faded, adjacent), undefined)
  assert.equal(cleared.faded.chunks.get('4,3,0'), next.faded.chunks.get('4,3,0'))
})
