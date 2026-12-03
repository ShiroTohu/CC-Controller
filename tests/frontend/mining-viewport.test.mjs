import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import {
  createMiningProjection,
  cutEdgeAxis,
  extrusionGuide,
  gridToWorld,
  miningMaskLines,
  pickMiningElement,
  snappedExtrusion
} from '../../frontend/src/renderer/src/lib/miningViewport.ts'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { OrthographicCamera, PerspectiveCamera } = require('three')

function cubeFixture(offset = 0) {
  const vertices = [
    [0, 0, 0],
    [2, 0, 0],
    [2, 2, 0],
    [0, 2, 0],
    [0, 0, 2],
    [2, 0, 2],
    [2, 2, 2],
    [0, 2, 2]
  ].map(([x, y, z]) => ({ x: x + offset, y, z: z + offset }))
  const boundaries = [
    [3, 2, 1, 0],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7]
  ]
  return {
    mesh: {
      kind: 'mesh',
      vertices,
      faces: boundaries.map((vertices) => ({ vertices }))
    },
    faces: boundaries.map(([a, b, c, d]) => [
      [a, b, c],
      [a, c, d]
    ]),
    edges: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
      [4, 5],
      [5, 6],
      [6, 7],
      [7, 4],
      [0, 4],
      [1, 5],
      [2, 6],
      [3, 7]
    ]
  }
}

test('box-edge picking uses CSS tolerance, depth and authored axes in both projections', () => {
  const offset = -29_999_990
  const surface = cubeFixture(offset)
  const viewport = { width: 400, height: 400 }
  for (const camera of [
    new OrthographicCamera(-4, 4, 4, -4, -10, 30),
    new PerspectiveCamera(55, 1, 0.1, 30)
  ]) {
    camera.position.set(offset + 0.5, 0.5, offset + 8)
    camera.lookAt(offset + 0.5, 0.5, offset + 0.5)
    const projection = createMiningProjection(camera, viewport)
    const project = (x, y, z) =>
      projection.screen(
        projection.clip(
          gridToWorld({
            x: x + offset,
            y,
            z: z + offset
          })
        )
      )
    const top = project(1, 2, 2)
    const edge = pickMiningElement(surface, projection, { x: top.x, y: top.y - 7.9 }, 'edge')
    // Front X edge wins over the earlier stored, self-occluded back X edge.
    assert.deepEqual(edge, { kind: 'edge', vertices: [6, 7] })
    assert.equal(cutEdgeAxis(surface.mesh, edge.vertices), 'x')
    assert.equal(
      pickMiningElement(surface, projection, { x: top.x, y: top.y - 8.1 }, 'edge'),
      undefined
    )
    const right = pickMiningElement(surface, projection, project(2, 1, 2), 'edge')
    assert.equal(cutEdgeAxis(surface.mesh, right.vertices), 'y')
    assert.deepEqual(pickMiningElement(surface, projection, project(1, 1, 2), 'face'), {
      kind: 'face',
      index: 1
    })
    assert.deepEqual(pickMiningElement(surface, projection, project(2, 2, 2), 'vertex'), {
      kind: 'vertex',
      index: 6
    })
  }
  const camera = new OrthographicCamera(-4, 4, 4, -4, 0.1, 30)
  camera.position.set(offset + 8, 0.5, offset + 0.5)
  camera.lookAt(offset + 0.5, 0.5, offset + 0.5)
  const projection = createMiningProjection(camera, viewport)
  const edge = pickMiningElement(surface, projection, { x: 200, y: 150 }, 'edge')
  assert.equal(cutEdgeAxis(surface.mesh, edge.vertices), 'z')
})

test('snaps signed element displacement in the dominant or explicitly locked axis', () => {
  const surface = cubeFixture()
  const camera = new OrthographicCamera(-4, 4, 4, -4, 0.1, 30)
  camera.position.set(0.5, 0.5, 8)
  camera.lookAt(0.5, 0.5, 0.5)
  const projection = createMiningProjection(camera, {
    width: 400,
    height: 400
  })
  const guide = extrusionGuide(surface, { kind: 'edge', vertices: [5, 6] })
  assert.deepEqual(snappedExtrusion(projection, guide, { x: -78, y: 7 }), {
    x: -2,
    y: 0,
    z: 0
  })
  assert.deepEqual(snappedExtrusion(projection, guide, { x: 78, y: -52 }, 'y'), {
    x: 0,
    y: 1,
    z: 0
  })
  assert.deepEqual(snappedExtrusion(projection, guide, { x: 24, y: -6 }, 'x'), {
    x: 0,
    y: 0,
    z: 0
  })
  const face = extrusionGuide(surface, { kind: 'face', index: 1 })
  assert.deepEqual(snappedExtrusion(projection, face, { x: 54, y: 0 }), { x: 0, y: 0, z: 1 })
})

function asEdges(runs) {
  return miningMaskLines(runs).flatMap(({ origin, positions }) => {
    const edges = []
    for (let i = 0; i < positions.length; i += 6) {
      const points = positions.slice(i, i + 6).map((part, index) => part + origin['xyz'[index % 3]])
      edges.push(points.join(','))
    }
    return edges
  })
}

test('exact Blocks outline loses planar seams and retains a stepped reentrant edge', () => {
  const x = 29_999_990
  const base = { y: 0, z: 0, min_x: x, max_x: x + 1 }
  const straight = asEdges([base])
  assert.equal(straight.length, 16)
  const stepped = asEdges([base, { y: 0, z: 1, min_x: x, max_x: x }])
  const concave = [x + 0.5, -0.5, 0.5, x + 0.5, 0.5, 0.5].join(',')
  const samePlane = [x + 0.5, -0.5, -0.5, x + 0.5, 0.5, -0.5].join(',')
  assert.ok(stepped.includes(concave))
  assert.ok(!stepped.includes(samePlane))
  assert.equal(new Set(stepped).size, stepped.length)
  assert.equal(asEdges([{ ...base, max_x: x + 65_536 }]).length, 0)
  assert.equal(asEdges([{ ...base, min_x: 1e20, max_x: 1e20 }]).length, 0)
})

test('diagonally adjacent cells share one boundary edge without duplicates', () => {
  const edges = asEdges([
    { y: 0, z: 1, min_x: 0, max_x: 0 },
    { y: 0, z: 0, min_x: 1, max_x: 1 }
  ])
  assert.equal(edges.length, 23)
  assert.equal(new Set(edges).size, edges.length)
})
