import test from 'node:test'
import assert from 'node:assert/strict'
import { selectDeviceIds } from '../../frontend/src/renderer/src/lib/deviceSelection.ts'

test('ordinary clicks replace; Ctrl and Cmd toggle without mutating existing selection',()=>{
  const ids=[2,4]
  assert.deepEqual(selectDeviceIds(ids,7),[7])
  assert.deepEqual(selectDeviceIds(ids,7,{ctrlKey:true}),[2,4,7])
  assert.deepEqual(selectDeviceIds(ids,2,{metaKey:true}),[4])
  assert.deepEqual(selectDeviceIds([2],2,{ctrlKey:true}),[])
  assert.deepEqual(ids,[2,4])
})
