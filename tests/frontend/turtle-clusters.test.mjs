import assert from 'node:assert/strict'
import test from 'node:test'
import { clusterTurtles } from '../../frontend/src/renderer/src/lib/turtleClusters.ts'

const point = (id, x, y = 100) => ({ id, x, y })

test('nearby turtle labels group while distant groups and singletons stay separate', () => {
  const screen = [point(5, 320), point(2, 110), point(3, 97), point(1, 90), point(4, 300), point(6, 550)]
  assert.deepEqual(clusterTurtles(screen, []), [
    { ids: [1, 2, 3], x: 99, y: 100 },
    { ids: [4, 5], x: 310, y: 100 }
  ])
  assert.deepEqual(clusterTurtles([point(1, 0), point(2, 50), point(3, 100)], []), [
    { ids: [1, 2], x: 25, y: 100 }
  ])
})

test('a small camera movement does not immediately split an existing group', () => {
  const close = [point(1, 100), point(2, 160)]
  const slightlyFarther = [point(1, 100), point(2, 169)]
  const grouped = clusterTurtles(close, [])
  assert.equal(clusterTurtles(slightlyFarther, []).length, 0)
  assert.deepEqual(clusterTurtles(slightlyFarther, grouped)[0].ids, [1, 2])
  assert.equal(clusterTurtles([point(1, 100), point(2, 178)], grouped).length, 0)
})
