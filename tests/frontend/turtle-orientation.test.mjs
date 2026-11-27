import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { createTurtleTurn, sampleTurtleTurn, TURTLE_MODEL_YAW, turtleHeadingYaw } from '../../frontend/src/renderer/src/lib/turtleOrientation.ts'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { Vector3 } = require('three')
const yAxis = new Vector3(0, 1, 0)
for (const [heading, expected] of [
  ['north', [0, 0, -1]], ['east', [1, 0, 0]],
  ['south', [0, 0, 1]], ['west', [-1, 0, 0]]
]) {
  test(`GLB front faces ${heading}`, () => {
    const front = new Vector3(1, 0, 0)
      .applyAxisAngle(yAxis, TURTLE_MODEL_YAW)
      .applyAxisAngle(yAxis, turtleHeadingYaw[heading])
    assert.ok(front.distanceTo(new Vector3(...expected)) < 1e-8)
  })
}

test('turn duration follows measured server action pace', () => {
  const normal = createTurtleTurn(0, 'east', 400)
  const slow = createTurtleTurn(0, 'east', 800)
  const fast = createTurtleTurn(0, 'east', 200)
  assert.equal(normal.duration, 0.4)
  assert.equal(slow.duration, 0.8)
  assert.equal(fast.duration, 0.2)
  assert.equal(sampleTurtleTurn(normal, 0), 0)
  assert.ok(Math.abs(sampleTurtleTurn(normal, 0.2) + Math.PI / 4) < 1e-10)
  assert.equal(sampleTurtleTurn(normal, 0.4), -Math.PI / 2)
  assert.ok(sampleTurtleTurn(slow, 0.4) > -Math.PI / 2, 'slower server must not finish at normal speed')
})

test('wraps through the shortest angle and retargets from the current rendered heading', () => {
  const turn = createTurtleTurn(-Math.PI / 2, 'south', 400)
  assert.ok(Math.abs(turn.to + Math.PI) < 1e-10, 'must turn 90°, not spin 270° across ±π')
  const current = sampleTurtleTurn(turn, 0.2)
  const redirected = createTurtleTurn(current, 'north', 400)
  assert.equal(sampleTurtleTurn(redirected, 0), current)
  assert.ok(Math.abs(redirected.to - redirected.from) <= Math.PI)
  assert.ok(Math.abs(createTurtleTurn(0, 'south', 400).duration - 0.8) < 1e-10)
})

test('old telemetry falls back safely, while unchanged headings do not need an animation', () => {
  assert.equal(createTurtleTurn(0, 'east').duration, 0.4)
  assert.equal(createTurtleTurn(0, 'east', NaN).duration, 0.4)
  assert.equal(sampleTurtleTurn(createTurtleTurn(0, 'north', 800), 0), 0)
  assert.equal(sampleTurtleTurn(createTurtleTurn(0, 'east', 400), 100), -Math.PI / 2)
})
