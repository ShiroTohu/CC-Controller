import test from 'node:test'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { worldBatchReducer, worldReducer, initialWorld } from '../../frontend/src/renderer/src/lib/worldState.ts'
import { terrainChunks } from '../../frontend/src/renderer/src/lib/terrainMeshing.ts'

const block = (x, name = 'stone') => ({ x, y: 63, z: 0, name, direction: null })
const computer = (x) => ({ id:1, x, y:63, z:0, label:'Scout', type:'turtle', direction:'north', online:true, last_online:'2026-11-27' })

test('distant air and duplicate observations leave existing GPU groups intact', () => {
  const state = { ...initialWorld, blocks:[block(0)], ready:true }
  const chunks = terrainChunks(state.blocks)
  const air = { message:'block', data:block(100, 'minecraft:air') }
  const observed = worldReducer(state, air)
  assert.equal(terrainChunks(observed.blocks, chunks).get('0,3,0'), chunks.get('0,3,0'))
  assert.equal(worldReducer(observed, air), observed)
  assert.equal(worldReducer(state, { message:'block', data:block(0) }), state)
  const moved = worldReducer(state, { message:'computer', data:computer(100) })
  assert.equal(moved.blocks, state.blocks)
})

test('batched ordered updates match individual events, including turtle occupancy and deletion', () => {
  const events = [
    { message:'block', data:block(0) },
    { message:'block', data:block(1) },
    { message:'block', data:block(0, 'dirt') },
    { message:'computer', data:computer(1) },
    { message:'block', data:block(0, 'minecraft:air') },
    { message:'block', data:block(2) },
    ...Array.from({length:250}, (_,id) => ({ message:'log', data:{ id, computer_id:1, message:`log ${id}` } }))
  ]
  assert.deepEqual(worldBatchReducer(initialWorld, events), events.reduce(worldReducer, initialWorld))
})

test('snapshot and auth reset discard older queued updates without leaking data', () => {
  const snapshot = { computers:[], blocks:[block(2)], logs:[] }
  const events = [
    { message:'block', data:block(0) },
    { message:'snapshot', data:snapshot },
    { message:'block', data:block(3) },
    { message:'reset', data:{} },
    { message:'block', data:block(4) }
  ]
  assert.deepEqual(worldBatchReducer(initialWorld, events), events.reduce(worldReducer, initialWorld))
})

test('localized edits retain all unaffected chunk arrays and remove empty chunks', () => {
  const blocks = [block(-1), block(0), block(1), block(16), block(1000)]
  const first = terrainChunks(blocks)
  const edited = [blocks[0], blocks[1], block(1, 'dirt'), blocks[3], blocks[4]]
  const second = terrainChunks(edited, first)
  assert.equal(second.get('-1,3,0').blocks, first.get('-1,3,0').blocks)
  assert.equal(second.get('62,3,0'), first.get('62,3,0'))
  assert.notEqual(second.get('0,3,0'), first.get('0,3,0'))
  const third = terrainChunks([blocks[0]], second)
  assert.equal(third.size, 1)
})

test('a 6000-observation burst over 50000 blocks is applied in one terrain commit', () => {
  const blocks = Array.from({length:50000}, (_,x) => block(x))
  const state = { ...initialWorld, blocks, ready:true }
  const groups = terrainChunks(blocks)
  const events = Array.from({length:6000}, (_,i) => ({message:'block', data:block(32 + i % 16, i % 2 ? 'dirt' : 'stone')}))
  const start = performance.now()
  const next = worldBatchReducer(state, events)
  const nextGroups = terrainChunks(next.blocks, groups)
  const changed = [...nextGroups].filter(([key, value]) => groups.get(key) !== value)
  assert.equal(next.blocks.length, 50000)
  assert.ok(changed.length <= 3, `Only the edited chunk and its occupied neighbors should change, got ${changed.length}`)
  assert.equal(state.blocks[33].name, 'stone', 'previous React state remains immutable')
  console.log(`6000 observations / 50000 blocks: ${(performance.now() - start).toFixed(1)}ms, ${changed.length} changed terrain groups`)
})
