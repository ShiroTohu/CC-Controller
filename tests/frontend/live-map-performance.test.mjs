import test from 'node:test'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { worldBatchReducer, worldReducer, initialWorld } from '../../frontend/src/renderer/src/lib/worldState.ts'
import { groupBlockChunks, instanceCapacity } from '../../frontend/src/renderer/src/lib/blockChunks.ts'

const block = (x, name = 'stone') => ({ x, y: 63, z: 0, name, direction: null })
const computer = (x) => ({ id:1, x, y:63, z:0, label:'Scout', type:'turtle', direction:'north', online:true, last_online:'2026-11-27' })

test('air and duplicate observations do not invalidate terrain or GPU groups', () => {
  const state = { ...initialWorld, blocks:[block(0)], ready:true }
  assert.equal(worldReducer(state, { message:'block', data:block(100, 'minecraft:air') }), state)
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
  const first = groupBlockChunks(blocks)
  const edited = [blocks[0], blocks[1], block(1, 'dirt'), blocks[3], blocks[4]]
  const second = groupBlockChunks(edited, first)
  assert.equal(second.get('-1,3,0:stone'), first.get('-1,3,0:stone'))
  assert.equal(second.get('62,3,0:stone'), first.get('62,3,0:stone'))
  assert.notEqual(second.get('0,3,0:stone'), first.get('0,3,0:stone'))
  const third = groupBlockChunks([blocks[0]], second)
  assert.equal(third.size, 1)
  assert.equal(instanceCapacity(17), instanceCapacity(25))
  assert.ok(instanceCapacity(4096) >= 4096)
})

test('a 6000-observation burst over 50000 blocks is applied in one terrain commit', () => {
  const blocks = Array.from({length:50000}, (_,x) => block(x))
  const state = { ...initialWorld, blocks, ready:true }
  const groups = groupBlockChunks(blocks)
  const events = Array.from({length:6000}, (_,i) => ({message:'block', data:block(32 + i % 16, i % 2 ? 'dirt' : 'stone')}))
  const start = performance.now()
  const next = worldBatchReducer(state, events)
  const nextGroups = groupBlockChunks(next.blocks, groups)
  const changed = [...nextGroups].filter(([key, value]) => groups.get(key) !== value)
  assert.equal(next.blocks.length, 50000)
  assert.ok(changed.length <= 2, `Only the edited chunk's two materials should change, got ${changed.length}`)
  assert.equal(state.blocks[33].name, 'stone', 'previous React state remains immutable')
  console.log(`6000 observations / 50000 blocks: ${(performance.now() - start).toFixed(1)}ms, ${changed.length} changed terrain groups`)
})
