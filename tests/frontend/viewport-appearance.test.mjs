import test from 'node:test'
import assert from 'node:assert/strict'
import {
  daylightAt,
  parseViewportAppearance,
  viewportLightTime
} from '../../frontend/src/renderer/src/lib/viewportAppearance.ts'

test('viewport appearance restores valid personal preferences and defaults malformed values', () => {
  const stored = { mode: 'skybox', timeSource: 'fixed', fixedTime: '23:59' }
  const defaults = { mode: 'textures', timeSource: 'live', fixedTime: '12:00' }
  assert.deepEqual(parseViewportAppearance(JSON.stringify(stored)), stored)
  assert.deepEqual(parseViewportAppearance('{broken'), defaults)
  assert.deepEqual(
    parseViewportAppearance('{"mode":"other","timeSource":"unknown","fixedTime":"24:00"}'),
    defaults
  )
})

test('lighting follows the selected time and falls back to noon without live telemetry', () => {
  const live = parseViewportAppearance(null)
  assert.equal(viewportLightTime(live, 0), 0)
  assert.equal(viewportLightTime(live, null), 12)
  assert.equal(viewportLightTime({ ...live, timeSource: 'fixed', fixedTime: '19:30' }, 8), 19.5)
})

test('the day-night cycle retains brighter ambient fill than the regular viewport', () => {
  for (let minute = 0; minute < 1440; minute++) {
    assert.ok(daylightAt(minute / 60).ambient >= 0.7)
  }
  assert.ok(daylightAt(0).directional < daylightAt(12).directional)
  assert.ok(daylightAt(6).sun[0] > 0)
  assert.ok(daylightAt(18).sun[0] < 0)
})
