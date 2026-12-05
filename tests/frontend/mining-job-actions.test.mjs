import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commonMiningActions } from '../../frontend/src/renderer/src/lib/miningJobActions.ts'

const actions = (...states) => commonMiningActions(states.map((status) => ({ status })))

test('mining controls are the intersection of the selected confirmed jobs', () => {
  assert.deepEqual(actions(), [])
  assert.deepEqual(actions('running', 'Running'), ['pause', 'cancel'])
  assert.deepEqual(actions('paused', 'servicing'), ['resume', 'cancel'])
  assert.deepEqual(actions('running', 'paused', 'servicing'), ['cancel'])
  for (const unavailable of ['cancelling', 'cancelled', 'completed', 'unknown']) {
    assert.deepEqual(actions(unavailable), [])
    assert.deepEqual(actions('running', unavailable), [])
  }
})
