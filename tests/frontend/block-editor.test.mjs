import assert from 'node:assert/strict'
import test from 'node:test'
import {
  blockEditorProperties,
  blockPropertyValue
} from '../../frontend/src/renderer/src/components/blockEditorProperties.ts'
import { effectiveBlockState } from '../../frontend/src/renderer/src/lib/blockState.ts'

const block = (name, extra = {}) => ({ name: `minecraft:${name}`, x: 0, y: 64, z: -1, direction: null, ...extra })
const choices = (name, key) => blockEditorProperties(block(name)).find((p) => p.key === key)?.options

test('typed menus cover supported families without recording defaults', () => {
  assert.deepEqual(choices('oak_slab', 'type'), ['bottom', 'top', 'double'])
  assert.equal(choices('oak_stairs', 'shape').length, 5)
  assert.deepEqual(choices('stone_button', 'face'), ['floor', 'wall', 'ceiling'])
  assert.deepEqual(choices('redstone_wall_torch', 'lit'), [false, true])
  assert.deepEqual(choices('oak_door', 'hinge'), ['left', 'right'])
  assert.deepEqual(choices('oak_trapdoor', 'half'), ['bottom', 'top'])
  assert.deepEqual(choices('oak_pressure_plate', 'powered'), [false, true])
  assert.equal(choices('heavy_weighted_pressure_plate', 'power').at(-1), 15)
  assert.equal(choices('wheat', 'age').at(-1), 7)
  assert.deepEqual(choices('stripped_oak_wood', 'axis'), ['x', 'y', 'z'])
  assert.deepEqual(blockPropertyValue(block('oak_slab'), 'type'), { value: undefined, status: 'Unknown' })
})

test('manual > observed > inferred, and clearing only manual reveals verification', () => {
  const row = block('oak_stairs', { state: { facing: 'north' }, manual_state: { facing: 'east' } })
  assert.match(blockPropertyValue(row, 'facing', { facing: 'south' }).status, /Set manually/)
  assert.equal(blockPropertyValue(row, 'facing').value, 'east')
  const cleared = { ...row, manual_state: {} }
  assert.deepEqual(blockPropertyValue(cleared, 'facing', { facing: 'south' }), {
    value: 'north', status: 'Verified by turtle'
  })
  assert.deepEqual(blockPropertyValue(block('oak_stairs'), 'facing', { facing: 'south' }), {
    value: 'south', status: 'Inferred — unverified'
  })
})

test('unknown families retain every observed scalar property and type', () => {
  const row = { ...block('custom'), name: 'mod:custom', state: { mode: 'active', level: 3, enabled: true }, manual_state: { extra: false } }
  assert.deepEqual(blockEditorProperties(row).map(({ key, type }) => [key, type]), [
    ['enabled', 'boolean'], ['extra', 'boolean'], ['level', 'number'], ['mode', 'string']
  ])
  assert.equal(row.state.level, 3)
})

test('button edits override the legacy spelling without hiding the verified value', () => {
  const observed = block('oak_button', { state: { pressed: true, face: 'floor' } })
  const edited = { ...observed, manual_state: { powered: false } }
  assert.deepEqual(effectiveBlockState(edited), { powered: false, face: 'floor' })
  assert.deepEqual(observed.state, { pressed: true, face: 'floor' })
  assert.deepEqual(blockEditorProperties(edited).map(({ key }) => key), ['face', 'facing', 'powered'])
  assert.equal(blockPropertyValue(edited, 'powered').value, false)
  assert.deepEqual(blockPropertyValue(observed, 'powered'), {
    value: true,
    status: 'Verified by turtle'
  })
})
