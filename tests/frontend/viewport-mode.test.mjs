import test from 'node:test'
import assert from 'node:assert/strict'
import { VIEWPORT_MODES, viewportModeShortcut } from '../../frontend/src/renderer/src/lib/viewportMode.ts'

const chord = { code: 'Tab', ctrlKey: true, shiftKey: false, altKey: false,
  metaKey: false, isComposing: false, defaultPrevented: false }

test('the four viewport modes have stable integration identifiers', () => {
  assert.deepEqual(VIEWPORT_MODES, ['object', 'mining', 'build', 'pathfinding'])
})

test('Ctrl+Tab belongs only to a focused, non-editing viewport without other menus/dialogs', () => {
  assert.equal(viewportModeShortcut(chord, true, false, false), true)
  assert.equal(viewportModeShortcut(chord, false, false, false), false)
  assert.equal(viewportModeShortcut(chord, true, true, false), false)
  assert.equal(viewportModeShortcut(chord, true, false, true), false)
  for (const change of [{ ctrlKey: false }, { shiftKey: true }, { altKey: true },
    { metaKey: true }, { code: 'KeyR' }, { isComposing: true }, { defaultPrevented: true }])
    assert.equal(viewportModeShortcut({ ...chord, ...change }, true, false, false), false)
})
