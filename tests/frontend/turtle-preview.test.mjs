import test from 'node:test'
import assert from 'node:assert/strict'
import { advanceTurtlePreview, TURTLE_PREVIEW_FPS, TURTLE_PREVIEW_TURN_SECONDS } from '../../frontend/src/renderer/src/lib/turtlePreview.ts'

test('decorative preview makes one slow revolution in 30 seconds', () => {
  let yaw = Math.PI
  for(let i=0;i<TURTLE_PREVIEW_FPS*TURTLE_PREVIEW_TURN_SECONDS;i++) yaw=advanceTurtlePreview(yaw,1/TURTLE_PREVIEW_FPS)
  assert.ok(Math.abs(yaw-Math.PI)<1e-8)
  assert.equal(TURTLE_PREVIEW_FPS,30)
})

test('preview speed is frame-rate independent and does not catch up after a pause', () => {
  let slow=0,fast=0
  for(let i=0;i<30;i++) slow=advanceTurtlePreview(slow,1/30)
  for(let i=0;i<60;i++) fast=advanceTurtlePreview(fast,1/60)
  assert.ok(Math.abs(slow-fast)<1e-8)
  assert.equal(advanceTurtlePreview(0,100),advanceTurtlePreview(0,.1))
  assert.equal(advanceTurtlePreview(1,-1),1)
})
