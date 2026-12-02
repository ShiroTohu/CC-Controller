import test from 'node:test'
import assert from 'node:assert/strict'
import { lockRoutePoint, routeActions, routeLines, routeGuides, toggleRouteConstraint } from '../../frontend/src/renderer/src/lib/routes.ts'

test('plane locks hold only the excluded axis fixed', () => {
  const anchor={x:-50,y:70,z:20}, p={x:-42,y:90,z:30}
  assert.deepEqual(lockRoutePoint(p,anchor,'x',true),{x:-50,y:90,z:30})
  assert.deepEqual(lockRoutePoint(p,anchor,'y',true),{x:-42,y:70,z:30})
  assert.deepEqual(lockRoutePoint(p,anchor,'z',true),{x:-42,y:90,z:20})
})

test('axis/plane constraint shortcuts toggle independently', () => {
  const x=toggleRouteConstraint(null,'x',false)
  assert.deepEqual(x,{axis:'x',plane:false})
  assert.equal(toggleRouteConstraint(x,'x',false),null)
  const yz=toggleRouteConstraint(x,'x',true)
  assert.deepEqual(yz,{axis:'x',plane:true})
  assert.equal(toggleRouteConstraint(yz,'x',true),null)
  assert.deepEqual(toggleRouteConstraint(yz,'y',true),{axis:'y',plane:true})
})

test('guides extend both ways through the placement cube along free axes only', () => {
  const p={x:-50,y:70,z:20}
  for (const axis of ['x','y','z']) {
    const guides=routeGuides(p,{axis,plane:false})
    assert.equal(guides.length,1)
    assert.equal(guides[0].axis,axis)
    const index=['x','y','z'].indexOf(axis)
    for(let i=0;i<3;i++) {
      const middle=[p.x,p.y,p.z][i]
      assert.equal(guides[0].points[0][i],middle-(i===index?256:0))
      assert.equal(guides[0].points[1][i],middle+(i===index?256:0))
    }
    assert.deepEqual(routeGuides(p,{axis,plane:true}).map(g=>g.axis),['x','y','z'].filter(a=>a!==axis))
  }
  assert.deepEqual(routeGuides(p,null),[])
})

test('route previews and draft extensions are dashed; confirmed paths are solid', () => {
  const path = [{ x: 0, y: 63, z: 0 }, { x: 1, y: 63, z: 0 }]
  const placement = [path[1], { x: 2, y: 63, z: 0 }]
  assert.deepEqual(routeLines(path, false, placement), [
    { points: [[0, 63, 0], [1, 63, 0]], dashed: true },
    { points: [[1, 63, 0], [2, 63, 0]], dashed: true }
  ])
  assert.deepEqual(routeLines(path, true, placement).map(({ dashed }) => dashed), [false, true])
  assert.deepEqual(routeLines([], false, path.slice(0, 1)), [])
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
