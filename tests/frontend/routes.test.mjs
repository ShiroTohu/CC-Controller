import test from 'node:test'
import assert from 'node:assert/strict'
import { lockRoutePoint, routeActions, routeLines } from '../../frontend/src/renderer/src/lib/routes.ts'

test('known route sections are solid and unknown gaps dashed, with contiguous runs batched', () => {
  const path = [0,1,2,3,4].map(x=>({x,y:63,z:0}))
  const lines=routeLines(path,[false,false,true,false,false])
  assert.deepEqual(lines.map(l=>l.dashed),[false,true,false])
  assert.deepEqual(lines.map(l=>l.points.length),[2,3,2])
  assert.deepEqual(routeLines([],[]),[])
})

test('axis locking fixes the other two coordinates to the anchor', () => {
  const anchor = { x: -50, y: 70, z: 20 }, point = { x: -42, y: 90, z: 30 }
  assert.deepEqual(lockRoutePoint(point, anchor, 'x'), { x: -42, y: 70, z: 20 })
  assert.deepEqual(lockRoutePoint(point, anchor, 'y'), { x: -50, y: 90, z: 20 })
  assert.deepEqual(lockRoutePoint(point, anchor, 'z'), { x: -50, y: 70, z: 30 })
  assert.deepEqual(lockRoutePoint(point, anchor, null), point)
})

test('route actions turn minimally then move without digging', () => {
  const p = { x: 0, y: 63, z: 0 }
  assert.deepEqual(routeActions(p, { ...p, x: 1 }, 'north'), { actions: ['turnRight', 'forward'], direction: 'east' })
  assert.deepEqual(routeActions(p, { ...p, x: -1 }, 'north'), { actions: ['turnLeft', 'forward'], direction: 'west' })
  assert.deepEqual(routeActions(p, { ...p, z: 1 }, 'north').actions, ['turnRight', 'turnRight', 'forward'])
  assert.deepEqual(routeActions(p, { ...p, y: 64 }, 'south'), { actions: ['up'], direction: 'south' })
  assert.throws(() => routeActions(p, { ...p, x: 2 }, 'north'))
  assert.throws(() => routeActions(p, { ...p, x: 1 }, 'unknown'))
})
