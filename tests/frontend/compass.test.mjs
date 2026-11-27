import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { compassDirections, projectCompass } from '../../frontend/src/renderer/src/lib/compass.ts'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { Euler, Quaternion } = require('three')
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`)

test('cardinal directions follow Minecraft world axes', () => {
  assert.deepEqual(compassDirections.slice(0, 4).map(({ label, vector }) => [label, vector]), [
    ['N', [0, 0, -1]], ['E', [1, 0, 0]], ['S', [0, 0, 1]], ['W', [-1, 0, 0]]
  ])
})

test('north-facing camera shows east right, west left, and up above', () => {
  const points = projectCompass(new Quaternion())
  close(points.find(p => p.label === 'E').x, 48)
  close(points.find(p => p.label === 'W').x, -48)
  close(points.find(p => p.label === 'Up').y, -48)
  close(points.find(p => p.label === 'N').depth, -1)
})

test('camera yaw rotates the compass, keeping north opposite south', () => {
  const camera = new Quaternion().setFromEuler(new Euler(0, -Math.PI / 2, 0))
  const points = projectCompass(camera)
  close(points.find(p => p.label === 'N').x, -48)
  close(points.find(p => p.label === 'S').x, 48)
  close(points.find(p => p.label === 'E').depth, -1)
})

test('top-down camera shows north above and south below', () => {
  const camera = new Quaternion().setFromEuler(new Euler(-Math.PI / 2, 0, 0))
  const before = camera.clone()
  const points = projectCompass(camera)
  close(points.find(p => p.label === 'N').y, -48)
  close(points.find(p => p.label === 'S').y, 48)
  assert.ok(camera.equals(before), 'projection must not modify camera orientation')
  assert.ok(points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)))
})
