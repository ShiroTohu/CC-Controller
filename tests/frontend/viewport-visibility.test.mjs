import test from 'node:test'
import assert from 'node:assert/strict'
import { toggleViewportHidden } from '../../frontend/src/renderer/src/lib/viewportVisibility.ts'

test('individual visibility toggles without affecting other computers', () => {
  assert.deepEqual(toggleViewportHidden([2], [1]), [2, 1])
  assert.deepEqual(toggleViewportHidden([2, 1], [1]), [2])
})

test('folder visibility hides all, and restores a partially hidden folder', () => {
  assert.deepEqual(toggleViewportHidden([9], [1, 2]), [9, 1, 2])
  assert.deepEqual(toggleViewportHidden([9, 1], [1, 2]), [9])
  assert.deepEqual(toggleViewportHidden([9, 1, 2], [1, 2]), [9])
  assert.deepEqual(toggleViewportHidden([9], []), [9])
})
