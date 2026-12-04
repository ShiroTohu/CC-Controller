import test from 'node:test'
import assert from 'node:assert/strict'
import {
  daylightAt,
  defaultSkyColors,
  parseViewportAppearance,
  skyColorBlend,
  viewportLightTime
} from '../../frontend/src/renderer/src/lib/viewportAppearance.ts'

test('viewport appearance restores valid personal preferences and defaults malformed values', () => {
  const stored = { mode: 'skybox', timeSource: 'fixed', fixedTime: '23:59' }
  const defaults = {
    mode: 'textures',
    timeSource: 'live',
    fixedTime: '12:00',
    skyColors: defaultSkyColors,
    animateFluids: true,
    animateMiningHatches: true
  }
  assert.deepEqual(parseViewportAppearance(JSON.stringify(stored)), {
    ...stored,
    skyColors: defaultSkyColors,
    animateFluids: true,
    animateMiningHatches: true
  })
  assert.deepEqual(parseViewportAppearance('{broken'), defaults)
  assert.deepEqual(
    parseViewportAppearance('{"mode":"other","timeSource":"unknown","fixedTime":"24:00"}'),
    defaults
  )
  assert.equal(parseViewportAppearance('{"animateFluids":false}').animateFluids, false)
  assert.equal(parseViewportAppearance('{"animateMiningHatches":false}').animateMiningHatches, false)
})

test('personal sky colors restore valid swatches and fall back individually', () => {
  const parsed = parseViewportAppearance(
    JSON.stringify({
      skyColors: {
        dawn: { horizon: '#AABBCC', zenith: 'red' },
        day: null,
        dusk: { zenith: '#0a0b0c' }
      }
    })
  )
  assert.deepEqual(parsed.skyColors, {
    ...defaultSkyColors,
    dawn: { horizon: '#aabbcc', zenith: defaultSkyColors.dawn.zenith },
    dusk: { horizon: defaultSkyColors.dusk.horizon, zenith: '#0a0b0c' }
  })
})

test('sky colors blend smoothly through dawn and dusk and wrap at midnight', () => {
  for (const [hour, phase] of [
    [0, 'night'],
    [6, 'dawn'],
    [8, 'day'],
    [18, 'dusk'],
    [20, 'night'],
    [24, 'night']
  ]) {
    const blend = skyColorBlend(hour)
    assert.equal(blend.from, phase)
    assert.equal(blend.weight, 0)
  }
  assert.deepEqual(skyColorBlend(5), {
    from: 'night',
    to: 'dawn',
    weight: 0.5
  })
  assert.deepEqual(skyColorBlend(17), { from: 'day', to: 'dusk', weight: 0.5 })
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
