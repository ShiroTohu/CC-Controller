import test from 'node:test'
import assert from 'node:assert/strict'
import { initialWorld, worldReducer, LOG_LIMIT } from '../../frontend/src/renderer/src/lib/worldState.ts'

const computer = { id: 1, label: 'Scout', type: 'turtle', x: 0, y: 63, z: 0,
  direction: 'north', online: true, last_online: '2026-11-27T12:00:00+00:00' }

test('snapshot replaces stale state after reconnect', () => {
  const stale = { ...initialWorld, computers: [computer], ready: true }
  const fresh = worldReducer(stale, { message: 'snapshot', data: { computers: [], blocks: [], logs: [] } })
  assert.deepEqual(fresh, { ...initialWorld, ready: true })
})

test('early devices are visible without marking terrain ready or retaining an older map', () => {
  const stale = {...initialWorld,blocks:[{x:10,y:63,z:0,name:'stone'}],ready:true}
  const early = worldReducer(stale,{message:'devices',data:{computers:[computer],logs:[]}})
  assert.deepEqual(early,{computers:[computer],blocks:[],logs:[],ready:false})
  const complete = worldReducer(early,{message:'snapshot',data:{computers:[computer],logs:[],blocks:[{x:20,y:63,z:0,name:'stone'}]}})
  assert.equal(complete.ready,true)
  assert.deepEqual(complete.computers,[computer])
  assert.equal(complete.blocks[0].x,20)
  const updated = worldReducer(complete,{message:'computer',data:{...computer,x:20}})
  assert.equal(updated.blocks.length,0,'Buffered movement still clears occupied terrain after the snapshot')
  assert.deepEqual(worldReducer(updated,{message:'reset',data:{}}),initialWorld)
})

test('authorization reset discards all private data', () => {
  const stale = { ...initialWorld, computers: [computer], logs: [{ id: 1, message: 'Private' }], ready: true }
  assert.deepEqual(worldReducer(stale, { message: 'reset', data: {} }), initialWorld)
})

test('position, facing and disconnect update one turtle without duplicates', () => {
  let state = worldReducer(initialWorld, { message: 'computer', data: computer })
  state = worldReducer(state, { message: 'computer', data: { ...computer, x: -16, direction: 'west' } })
  assert.equal(state.computers.length, 1)
  assert.equal(state.computers[0].x, -16)
  assert.equal(state.computers[0].direction, 'west')
  state = worldReducer(state, { message: 'computer', data: { ...state.computers[0], online: false } })
  assert.equal(state.computers[0].online, false)
})

test('block upserts deduplicate and turtle occupancy removes stale blocks', () => {
  let state = worldReducer(initialWorld, { message: 'block', data: { x: 0, y: 63, z: 0, name: 'stone' } })
  state = worldReducer(state, { message: 'block', data: { x: 0, y: 63, z: 0, name: 'dirt' } })
  assert.equal(state.blocks.length, 1)
  assert.equal(state.blocks[0].name, 'dirt')
  state = worldReducer(state, { message: 'computer', data: computer })
  assert.equal(state.blocks.length, 0)
})

test('log history is bounded and duplicate events are idempotent', () => {
  let state = initialWorld
  for (let id = 1; id <= LOG_LIMIT + 20; id++) {
    state = worldReducer(state, { message: 'log', data: { id, computer_id: 1, level: 'info', message: String(id) } })
  }
  assert.equal(state.logs.length, LOG_LIMIT)
  assert.equal(state.logs[0].id, 21)
  state = worldReducer(state, { message: 'log', data: state.logs.at(-1) })
  assert.equal(state.logs.length, LOG_LIMIT)
})

test('air observations clear stale blocks without rendering air, including after reconnect', () => {
  const stone = { x: 4, y: 63, z: 0, name: 'minecraft:stone' }
  let state = worldReducer(initialWorld, { message: 'block', data: stone })
  state = worldReducer(state, { message: 'block', data: { ...stone, name: 'minecraft:air' } })
  assert.equal(state.blocks.length, 0)
  state = worldReducer(state, { message: 'snapshot', data: {
    computers: [], logs: [], blocks: [stone, { x: 5, y: 63, z: 0, name: 'minecraft:cave_air' }]
  } })
  assert.deepEqual(state.blocks, [stone])
})
