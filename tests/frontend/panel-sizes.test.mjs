import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_PANEL_SIZES, fitPanelSizes, parsePanelSizes } from '../../frontend/src/renderer/src/lib/panelSizes.ts'

test('stored sizes validate individual values and tolerate unavailable/corrupt storage', () => {
  assert.deepEqual(parsePanelSizes(null), DEFAULT_PANEL_SIZES)
  assert.deepEqual(parsePanelSizes('{broken'), DEFAULT_PANEL_SIZES)
  assert.deepEqual(parsePanelSizes('null'), DEFAULT_PANEL_SIZES)
  assert.deepEqual(parsePanelSizes('{"diagnostics":420,"logs":-1}'), { ...DEFAULT_PANEL_SIZES, diagnostics:420 })
})

test('desktop resizing preserves usable map space and clamps oversized panels', () => {
  const result = fitPanelSizes({ ...DEFAULT_PANEL_SIZES, diagnostics:9999, logs:9999 }, 1000, 700)
  assert.equal(result.mobile, false)
  assert.equal(result.diagnostics, 834)
  assert.equal(result.logs, 574)
})

test('stacked mobile panels fit small windows without losing the map', () => {
  for (const height of [100, 300, 600]) {
    const result = fitPanelSizes(DEFAULT_PANEL_SIZES, 390, height)
    assert.equal(result.mobile, true)
    assert.ok(result.diagnostics >= 0 && result.logs >= 0)
    assert.ok(result.diagnostics + result.logs <= Math.max(0, height - 132) + 0.001)
  }
})

test('window fitting does not overwrite preferred desktop sizes', () => {
  const sizes = { ...DEFAULT_PANEL_SIZES, diagnostics:500, logs:350 }
  fitPanelSizes(sizes, 390, 400)
  assert.equal(fitPanelSizes(sizes, 1400, 900).diagnostics, 500)
  assert.equal(fitPanelSizes(sizes, 1400, 900).logs, 350)
})
