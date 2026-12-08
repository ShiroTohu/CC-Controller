import test from 'node:test'
import assert from 'node:assert/strict'
import {
  atmosphericHazeDensity,
  daylightAt,
  defaultLightingEffects,
  defaultSkyColors,
  parseViewportAppearance,
  skyColorBlend,
  usesViewportShadows,
  viewportLightTime
} from '../../frontend/src/renderer/src/lib/viewportAppearance.ts'

test('atmospheric haze eases across the local zoom limit and stays visible in overview', () => {
  const viewDistance = 768
  const localLimit = viewDistance * 0.75
  const density = (depth) => atmosphericHazeDensity(viewDistance, depth)
  assert.equal(density(86), 1.85 / viewDistance)
  assert.ok(Math.abs(density(localLimit + 1) / density(localLimit - 1) - 1) < 0.01)
  const wideDepth = 4096
  const opacity = 1 - Math.exp(-((density(wideDepth) * wideDepth) ** 2))
  assert.ok(opacity > 0.25 && opacity < 0.5)
})

test('viewport appearance restores valid personal preferences and defaults malformed values', () => {
  const stored = { mode: 'skybox', timeSource: 'fixed', fixedTime: '23:59', showFps: true, showClouds: true, useWebGPU: true, animateLeaves: true }
  const defaults = {
    mode: 'textures',
    timeSource: 'live',
    fixedTime: '12:00',
    skyColors: defaultSkyColors,
    lightingEffects: defaultLightingEffects,
    animateFluids: true,
    animateLeaves: false,
    underwaterTint: true,
    showFps: false,
    showClouds: false,
    animateMiningHatches: true,
    useWebGPU: false
  }
  assert.deepEqual(parseViewportAppearance(JSON.stringify(stored)), {
    ...stored,
    skyColors: defaultSkyColors,
    lightingEffects: defaultLightingEffects,
    animateFluids: true,
    underwaterTint: true,
    animateMiningHatches: true
  })
  assert.deepEqual(parseViewportAppearance('{broken'), defaults)
  assert.deepEqual(
    parseViewportAppearance('{"mode":"other","timeSource":"unknown","fixedTime":"24:00"}'),
    defaults
  )
  assert.equal(parseViewportAppearance('{"animateFluids":false}').animateFluids, false)
  assert.equal(parseViewportAppearance('{"underwaterTint":false}').underwaterTint, false)
  assert.equal(parseViewportAppearance('{"showFps":"true"}').showFps, false)
  assert.equal(parseViewportAppearance('{"showClouds":"true"}').showClouds, false)
  assert.equal(parseViewportAppearance('{"animateMiningHatches":false}').animateMiningHatches, false)
  assert.equal(parseViewportAppearance('{"useWebGPU":"true"}').useWebGPU, false)
})

test('lighting effects restore independently and shadows require a time-of-day light', () => {
  const { lightingEffects } = parseViewportAppearance(
    '{"lightingEffects":{"softShadows":true,"stars":false,"caveShading":false,"blockLight":false,"atmosphericHaze":"false"}}'
  )
  assert.deepEqual(lightingEffects, {
    ...defaultLightingEffects,
    softShadows: true,
    stars: false,
    caveShading: false,
    blockLight: false
  })
  assert.equal(usesViewportShadows('skybox', lightingEffects), true)
  assert.equal(usesViewportShadows('lighting', lightingEffects), true)
  assert.equal(usesViewportShadows('textures', lightingEffects), false)
  assert.equal(usesViewportShadows('skybox', { ...lightingEffects, sunMoonLighting: false }), false)
  assert.equal(usesViewportShadows('skybox', defaultLightingEffects), false)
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

test('sunlight and moonlight trade off at the horizon and stars fade through twilight', () => {
  for (let minute = 0; minute < 1440; minute++) {
    const { sun, sunlight, moonlight, starlight } = daylightAt(minute / 60)
    assert.equal(sun[1] > 0 ? moonlight : sunlight, 0)
    assert.ok(starlight >= 0 && starlight <= 1)
  }
  assert.ok(daylightAt(0).moonlight > 0)
  assert.ok(daylightAt(12).sunlight > daylightAt(0).moonlight)
  assert.ok(daylightAt(6.5).sunlight < daylightAt(12).sunlight)
  assert.ok(daylightAt(6).sun[0] > 0)
  assert.ok(daylightAt(18).sun[0] < 0)
  assert.equal(daylightAt(0).starlight, 1)
  assert.equal(daylightAt(12).starlight, 0)
  assert.ok(daylightAt(5).starlight > daylightAt(5.5).starlight)
  assert.ok(daylightAt(18.5).starlight < daylightAt(19).starlight)
})
