import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { TURTLE_MODEL_YAW, turtleHeadingYaw } from '../../frontend/src/renderer/src/lib/turtleOrientation.ts'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { Vector3 } = require('three')
const yAxis = new Vector3(0, 1, 0)
for (const [heading, expected] of [
  ['north', [0, 0, -1]], ['east', [1, 0, 0]],
  ['south', [0, 0, 1]], ['west', [-1, 0, 0]]
]) {
  test(`GLB front and heading indicator both face ${heading}`, () => {
    const front = new Vector3(1, 0, 0)
      .applyAxisAngle(yAxis, TURTLE_MODEL_YAW)
      .applyAxisAngle(yAxis, turtleHeadingYaw[heading])
    const indicator = new Vector3(0, 0, -1).applyAxisAngle(yAxis, turtleHeadingYaw[heading])
    assert.ok(front.distanceTo(new Vector3(...expected)) < 1e-8)
    assert.ok(front.distanceTo(indicator) < 1e-8)
  })
}
