import test from 'node:test'
import assert from 'node:assert/strict'
import {
  animationFrameAt,
  textureAnimation
} from '../../frontend/src/renderer/src/lib/textureAnimation.ts'

test('Java fluid animation reads frame layout, order, delays, and interpolation', () => {
  const animation = textureAnimation(
    {
      width: 16,
      height: 8,
      frametime: 3,
      frames: [3, { index: 0, time: 5 }, 3, 5],
      interpolate: true
    },
    32,
    16
  )
  assert.deepEqual(animation, {
    width: 16,
    height: 8,
    columns: 2,
    frames: [
      { index: 3, ticks: 3 },
      { index: 0, ticks: 5 },
      { index: 3, ticks: 3 }
    ],
    interpolate: true
  })
  assert.deepEqual(textureAnimation({}, 32, 96).frames, [
    { index: 0, ticks: 1 },
    { index: 1, ticks: 1 },
    { index: 2, ticks: 1 }
  ])
})

test('static and invalid fluid images fall back to the normal tile', () => {
  assert.equal(textureAnimation(undefined, 32, 64), null)
  assert.equal(textureAnimation({}, 32, 32), null)
  assert.equal(textureAnimation({ width: 10, height: 10 }, 32, 64), null)
  assert.equal(textureAnimation({ frames: [-1, 2] }, 32, 64), null)
})

test('frame selection respects exact boundaries and loops', () => {
  const times = [2, 5, 6]
  assert.deepEqual(
    [0, 1.99, 2, 4.99, 5, 6, 8].map((ticks) => animationFrameAt(ticks, times)),
    [0, 0, 1, 1, 2, 0, 1]
  )
})
