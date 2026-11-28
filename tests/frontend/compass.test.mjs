import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { AXIS_COLORS, compassDirections, projectCompass, createCompassTransition, numpadView } from '../../frontend/src/renderer/src/lib/compass.ts'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { Euler, Quaternion, PerspectiveCamera, Vector3 } = require('three')
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`)

test('Blender numpad views use Z front, X right, Y top and Ctrl for opposites', () => {
  const event = { ctrlKey:false,altKey:false,metaKey:false,shiftKey:false }
  for (const [code,axis] of [['Numpad1','Z'],['Numpad3','X'],['Numpad7','Y']]) {
    assert.equal(numpadView({...event,code}).axis,`+${axis}`)
    assert.equal(numpadView({...event,code,ctrlKey:true}).axis,`−${axis}`)
    for (const modifier of ['altKey','metaKey','shiftKey']) assert.equal(numpadView({...event,code,[modifier]:true}),undefined)
  }
  for (const code of ['Digit1','Digit3','Digit7','Numpad5','End','Home','']) assert.equal(numpadView({...event,code}),undefined)
})

test('cardinal directions follow Minecraft world axes', () => {
  assert.deepEqual(compassDirections.slice(0, 4).map(({ label, vector }) => [label, vector]), [
    ['N', [0, 0, -1]], ['E', [1, 0, 0]], ['S', [0, 0, 1]], ['W', [-1, 0, 0]]
  ])
})

test('Down is opposite Up', () => {
  assert.deepEqual(compassDirections.find(p => p.label === 'Down').vector, [0, -1, 0])
})

test('both ends of each axis use the grid-aligned red X, green Y, blue Z palette', () => {
  assert.deepEqual(AXIS_COLORS, {x:'#ff0000',y:'#00ff00',z:'#0000ff'})
  for (const direction of compassDirections) {
    assert.equal(direction.color, AXIS_COLORS[direction.axis.slice(-1).toLowerCase()])
  }
})

for (const direction of compassDirections) {
  test(`transition to ${direction.label} preserves target and zoom with a finite orientation`, () => {
    const camera = new PerspectiveCamera()
    const target = new Vector3(100, 64, -20)
    camera.position.copy(target).add(new Vector3(8, 8, 8))
    const radius = camera.position.distanceTo(target)
    const controls = {
      target: target.clone(), enableDamping: true,
      update() { camera.lookAt(this.target) }
    }
    const before = camera.position.clone()
    const advance = createCompassTransition(camera, controls, direction)
    advance(0)
    assert.ok(camera.position.distanceTo(before) < 1e-8, 'must start at the current view')
    advance(0.5)
    close(camera.position.distanceTo(target), radius)
    assert.ok(camera.position.distanceTo(before) > 0.01, 'must animate through an intermediate view')
    advance(1)
    assert.ok(controls.target.equals(target))
    close(camera.position.distanceTo(target), radius)
    assert.equal(controls.enableDamping, true)
    const offset = camera.position.clone().sub(target).normalize()
    assert.ok(offset.distanceTo(new Vector3(...direction.vector)) < 2e-6)
    assert.ok(camera.quaternion.toArray().every(Number.isFinite))
    const orb = projectCompass(camera.quaternion).find(p => p.label === direction.label)
    assert.ok(Math.abs(orb.x) < 0.001 && Math.abs(orb.y) < 0.001 && orb.depth > 0.999)
    createCompassTransition(camera, controls, direction, false)(1)
    assert.ok(camera.position.clone().sub(target).normalize().distanceTo(new Vector3(...direction.vector)) < 2e-6, 'repeating an explicit keyboard view must not flip sides')
    const flip = createCompassTransition(camera, controls, direction)
    flip(1)
    const flippedOffset = camera.position.clone().sub(target).normalize()
    assert.ok(flippedOffset.distanceTo(new Vector3(...direction.vector).negate()) < 2e-6, 'selecting the current side must flip to its opposite')
    close(camera.position.distanceTo(target), radius)
  })
}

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
