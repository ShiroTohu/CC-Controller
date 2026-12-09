import assert from 'node:assert/strict'
import { explorationDraftRegion } from '../../frontend/src/renderer/src/lib/explorationRegion.ts'
import test from 'node:test'
import {
  boxToMesh,
  closeMiningBoundary,
  extrudeMiningElement,
  fillMiningFace,
  geometryBoxRuns,
  loopCutLimit,
  miningMeshEdges,
  miningMeshTriangles,
  miningOpenEdges,
  moveMiningFace,
  moveMiningShape,
  previewMiningExtrusion,
  removeLooseMiningWires,
  removeMiningWireTip,
  scaleMiningShape,
  subtractMiningPoints,
  subdivideMiningCuboid,
  triangulateMiningFaces,
  validateMiningGeometry
} from '../../frontend/src/renderer/src/lib/miningGeometry.ts'

const point = (x, y, z) => ({ x, y, z })
const box = (lower, upper) => ({ kind: 'box', lower, upper })
const shape = (geometry, id = 'shape', block_types = null) => ({ id, geometry, block_types })
const mesh = (vertices, faces, wires) => ({
  kind: 'mesh', vertices, faces: faces.map((vertices) => ({ vertices })), wires
})
const runsOf = (geometry) => {
  const result = validateMiningGeometry([shape(geometry)])
  assert.equal(result.status, 'valid', result.error)
  return result.unionRuns
}
const cells = (runs) => runs.flatMap(({ y, z, min_x, max_x }) =>
  Array.from({ length: max_x - min_x + 1 }, (_, index) => point(min_x + index, y, z))
)

function prism(polygon, depth = 1) {
  const base = polygon.map(([x, y]) => point(x, y, 0))
  const top = base.map(({ x, y }) => point(x, y, depth))
  const border = base.map((_, index) => index)
  const cap = border.map((index) => index + base.length)
  return mesh([...base, ...top], [
    [...border].reverse(), cap,
    ...border.map((id, index) => {
      const next = (index + 1) % base.length
      return [id, border[next], cap[next], cap[index]]
    })
  ])
}

test('boxes and converted meshes select the same inclusive grid cells, even at world limits', () => {
  const geometry = box(point(29_999_998, -64, -30_000_000), point(30_000_000, -62, -29_999_999))
  const expected = []
  for (let y = -64; y <= -62; y++)
    for (let z = -30_000_000; z <= -29_999_999; z++)
      for (let x = 29_999_998; x <= 30_000_000; x++) expected.push(point(x, y, z))
  assert.deepEqual(cells(geometryBoxRuns(geometry)), expected)
  assert.deepEqual(runsOf(boxToMesh(geometry)), geometryBoxRuns(geometry))
  assert.equal(miningMeshEdges(boxToMesh(geometry)).length, 12)
  assert.equal(miningMeshTriangles(geometry).length, 12)
  assert.throws(
    () => geometryBoxRuns(box(point(0, 0, 0), point(30_000_000, 319, 30_000_000))),
    /at most/
  )
})

test('moving a whole shape preserves its extrusions and translates every occupied cell', () => {
  const original = box(point(0, 50, 0), point(1, 51, 1))
  const extruded = extrudeMiningElement(original, { kind: 'face', index: 3 }, point(2, 0, 0))
  assert.equal(extruded.ok, true, extruded.error)
  const moved = moveMiningShape(extruded.geometry, point(-3, 1, 4))
  assert.deepEqual(moved.faces, extruded.geometry.faces)
  assert.deepEqual(
    cells(runsOf(moved)),
    cells(runsOf(extruded.geometry)).map(({ x, y, z }) => point(x - 3, y + 1, z + 4))
  )
  assert.deepEqual(moveMiningShape(original, point(2, 0, 0)), box(point(2, 50, 0), point(3, 51, 1)))
  assert.equal(moveMiningShape(original, point(0, -115, 0)), undefined)
})

test('scaling a cube or extruded shape snaps its bounds without dropping faces', () => {
  const original = box(point(0, 50, 0), point(1, 51, 1))
  assert.deepEqual(scaleMiningShape(original, 2), box(point(-1, 49, -1), point(2, 52, 2)))
  assert.deepEqual(scaleMiningShape(original, 2, 'x'), box(point(-1, 50, 0), point(2, 51, 1)))
  assert.deepEqual(scaleMiningShape(original, 2, 'y', true), box(point(-1, 50, -1), point(2, 51, 2)))
  const oddBox = box(point(0, 50, 0), point(2, 51, 1))
  assert.deepEqual(scaleMiningShape(oddBox, 2 / 3, 'x'), box(point(1, 50, 0), point(2, 51, 1)))
  assert.equal(scaleMiningShape(original, 200), undefined)
  const largeBox = scaleMiningShape(original, 100)
  assert.equal(validateMiningGeometry([shape(largeBox)]).status, 'oversized')
  assert.equal(miningMeshTriangles(largeBox).length, 12)

  const extruded = extrudeMiningElement(original, { kind: 'face', index: 3 }, point(2, 0, 0))
  assert.equal(extruded.ok, true, extruded.error)
  const scaled = scaleMiningShape(extruded.geometry, 2)
  assert.deepEqual(scaled.faces, extruded.geometry.faces)
  assert.equal(cells(runsOf(scaled)).length, cells(runsOf(extruded.geometry)).length * 8)
  assert.equal(scaleMiningShape(extruded.geometry, 0.01), undefined)
  const largeMesh = scaleMiningShape(extruded.geometry, 100)
  assert.deepEqual(largeMesh.faces, extruded.geometry.faces)
  assert.deepEqual(miningMeshTriangles(largeMesh), miningMeshTriangles(extruded.geometry))
  assert.equal(validateMiningGeometry([shape(largeMesh)]).status, 'oversized')
  const scaledBack = scaleMiningShape(largeMesh, 0.01)
  assert.deepEqual(runsOf(scaledBack), runsOf(extruded.geometry))
})

test('a 45-degree prism includes exact diagonal centers under reflection and negative translation', () => {
  const triangle = prism([[0, 0], [3, 0], [3, 3]])
  const expected = [
    point(0, 0, 0), point(1, 0, 0), point(2, 0, 0),
    point(1, 1, 0), point(2, 1, 0), point(2, 2, 0)
  ]
  assert.deepEqual(cells(runsOf(triangle)), expected)
  assert.deepEqual(explorationDraftRegion([shape(triangle)]).region, { runs: runsOf(triangle) })
  const reflected = {
    ...triangle,
    vertices: triangle.vertices.map(({ x, y, z }) => point(-29_999_997 - x, y - 64, z - 30_000_000))
  }
  const expectedReflected = expected
    .map(({ x, y, z }) => point(-29_999_998 - x, y - 64, z - 30_000_000))
    .sort((a, b) => a.y - b.y || a.x - b.x)
  assert.deepEqual(cells(runsOf(reflected)), expectedReflected)
})

test('cell centers on mesh edges are included and near-outside centers stay excluded', () => {
  const tetra = mesh([point(0, 0, 0), point(3, 0, 0), point(3, 3, 0), point(3, 3, 3)], [
    [2, 1, 0], [0, 1, 3], [1, 2, 3], [2, 0, 3]
  ])
  const expected = []
  for (let y = 0; y < 3; y++)
    for (let z = 0; z <= y; z++)
      for (let x = y; x < 3; x++) expected.push(point(x, y, z))
  assert.deepEqual(cells(runsOf(tetra)), expected)
  assert.deepEqual(explorationDraftRegion([shape(tetra)]).region, { runs: runsOf(tetra) })
  const shallow = prism([[0, 0], [10_000, 0], [10_000, 1]])
  shallow.vertices = shallow.vertices.map(({ x, y, z }) => point(x + 29_990_001, y, z))
  assert.deepEqual(runsOf(shallow), [{ y: 0, z: 0, min_x: 29_995_001, max_x: 30_000_000 }])
})

test('triangulates concave boundaries deterministically and leaves the L notch empty', () => {
  const concave = prism([[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]], 3)
  const expected = []
  for (let y = 0; y < 3; y++)
    for (let z = 0; z < 3; z++)
      for (let x = 0; x < (y ? 1 : 3); x++) expected.push(point(x, y, z))
  assert.deepEqual(cells(runsOf(concave)), expected)
  assert.deepEqual(explorationDraftRegion([shape(concave)]).region, { runs: runsOf(concave) })
  assert.equal(triangulateMiningFaces(concave)[1].length, 4)
  assert.deepEqual(triangulateMiningFaces(concave), triangulateMiningFaces(structuredClone(concave)))
})

test('Pathfinding saves a world-wide sloped face as exact runs without expanding cells', () => {
  const wide = prism([[0, 0], [60_000_001, 0], [60_000_001, 2]], 3)
  wide.vertices = wide.vertices.map(({ x, y, z }) => point(x - 30_000_000, y + 63, z - 2))
  const result = explorationDraftRegion([shape(wide)])
  assert.equal(result.error, '')
  assert.deepEqual(result.region.runs, [63, 64].flatMap((y) => [-2, -1, 0].map((z) => ({
    y, z, min_x: y === 63 ? -15_000_000 : 15_000_001, max_x: 30_000_000
  }))))
  assert.equal(validateMiningGeometry([shape(wide)]).status, 'oversized')
})

test('open, disconnected, repeated and crossing surfaces never publish a partial mask', () => {
  const solid = boxToMesh(box(point(0, 0, 0), point(2, 2, 2)))
  const open = { ...solid, faces: solid.faces.slice(1) }
  const result = validateMiningGeometry([shape(solid, 'solid'), shape(open, 'open')])
  assert.equal(result.status, 'incomplete')
  assert.equal(result.shapeId, 'open')
  assert.equal(result.unionRuns, undefined)
  assert.equal(validateMiningGeometry([shape({
    ...solid, faces: [...solid.faces, { vertices: [...solid.faces[0].vertices].reverse() }]
  })]).status, 'invalid')
  assert.equal(validateMiningGeometry([shape({
    ...solid, vertices: [...solid.vertices, solid.vertices[0]]
  })]).status, 'invalid')
  const disconnected = {
    ...solid,
    vertices: [...solid.vertices, ...solid.vertices.map(({ x, y, z }) => point(x + 7, y, z))],
    faces: [...solid.faces, ...solid.faces.map(({ vertices }) => ({ vertices: vertices.map((id) => id + 8) }))]
  }
  assert.match(validateMiningGeometry([shape(disconnected)]).error, /connected shell/)

  const a = [point(0, 0, 0), point(4, 0, 0), point(0, 4, 0)]
  for (const b of [
    [point(1, 1, -1), point(1, 1, 1), point(1, 2, 0)], // proper crossing
    [point(1, 1, 0), point(1, 1, 1), point(1, 2, 1)], // touch at non-shared vertex
    [point(1, 1, 0), point(6, 1, 0), point(1, 6, 0)], // coplanar overlap
    [point(2, 0, 0), point(3, -1, 0), point(2, -1, 0)] // touches edge
  ]) {
    assert.match(
      validateMiningGeometry([shape(mesh([...a, ...b], [[0, 1, 2], [3, 4, 5]]))]).error,
      /overlap or intersect/
    )
  }
})

test('validates vertex fans and defers voxelization of oversized or complex drafts', () => {
  const pinched = mesh([
    point(0, 0, 0), point(1, 0, 0), point(0, 1, 0), point(0, 0, 1), point(-1, 0, 0)
  ], [[0, 1, 2], [0, 3, 4]])
  assert.match(validateMiningGeometry([shape(pinched)]).error, /vertex.*fan/i)
  assert.match(
    validateMiningGeometry([shape(prism([[0, 0], [30_000_000, 0], [30_000_000, 1]]))]).error,
    /candidate cells/
  )
  const wide = boxToMesh(box(point(0, 0, 0), point(65_535, 0, 0)))
  assert.match(
    validateMiningGeometry(Array.from({ length: 6 }, (_, index) => shape(wide, `${index}`))).error,
    /complexity/
  )
})

test('repeated Loop Cuts subdivide one closed shell and preserve its exact mask on every axis', () => {
  const source = box(point(-5, -5, -5), point(1, 1, 1))
  for (const axis of ['x', 'y', 'z']) {
    const cut = subdivideMiningCuboid(source, axis, 2)
    assert.equal(cut.faces.length, 14)
    assert.equal(miningOpenEdges(cut).length, 0)
    assert.deepEqual(runsOf(cut), geometryBoxRuns(source))
    assert.equal(loopCutLimit(cut, axis), 4)
    assert.equal(subdivideMiningCuboid(cut, axis, 5), undefined)
    const sameAxis = subdivideMiningCuboid(cut, axis, 1)
    const nextAxis = ['x', 'y', 'z'].find((other) => other !== axis)
    const cross = subdivideMiningCuboid(sameAxis, nextAxis, 1)
    assert.ok(cross.faces.length > sameAxis.faces.length)
    const keep = [point(-2, -1, 0)]
    const before = validateMiningGeometry([shape(source, 'same', ['mod:ore'])], keep)
    const after = validateMiningGeometry([shape(cross, 'same', ['mod:ore'])], keep)
    assert.deepEqual(after.byShapeId, before.byShapeId)
    assert.deepEqual(after.areaRuns, before.areaRuns)
  }
  assert.equal(loopCutLimit(box(point(0, 0, 0), point(0, 1, 1)), 'x'), 0)
  assert.equal(loopCutLimit(prism([[0, 0], [3, 0], [3, 3]]), 'x'), 0)
  assert.equal(loopCutLimit(box(point(0, 0, 0), point(500, 0, 0)), 'x'), 30)
})

test('face Move preserves face connectivity, uses checked triangulation, and rejects inversion', () => {
  const source = box(point(0, 0, 0), point(2, 2, 2))
  const mesh = boxToMesh(source)
  const keep = [point(1, 1, 1)]
  const neighbor = shape(box(point(10, 0, 0), point(11, 2, 2)), 'neighbor')
  const before = validateMiningGeometry([shape(source), neighbor], keep)
  const moved = moveMiningFace(source, 3, point(2, 0, 0))
  assert.equal(moved.ok, true, moved.error)
  assert.equal(moved.incomplete, false)
  assert.deepEqual(moved.geometry.faces.map((face) => face.vertices), mesh.faces.map((face) => face.vertices))
  assert.deepEqual(triangulateMiningFaces(moved.geometry), triangulateMiningFaces(mesh))
  assert.deepEqual(runsOf(moved.geometry), runsOf(box(point(0, 0, 0), point(4, 2, 2))))
  const after = validateMiningGeometry([shape(moved.geometry), neighbor], keep)
  assert.deepEqual(after.byShapeId.get('neighbor'), before.byShapeId.get('neighbor'))
  assert.equal(moveMiningFace(source, 3, point(-3, 0, 0)).ok, false)
  assert.equal(moveMiningFace(source, 3, point(-4, 0, 0)).ok, false)
  assert.equal(moveMiningFace(source, 3, point(0.2, 0, 0)).ok, false)
})

test('a simple open boundary is detectable and can be repaired without changing the solid', () => {
  const source = boxToMesh(box(point(0, 0, 0), point(2, 2, 2)))
  const open = { ...source, faces: source.faces.slice(1) }
  assert.equal(miningOpenEdges(open).length, 4)
  assert.equal(loopCutLimit(open, 'x'), 0)
  const filled = closeMiningBoundary(open)
  assert.equal(filled.ok, true, filled.error)
  assert.deepEqual(runsOf(filled.geometry), runsOf(source))
})

test('older wires and separate planar holes can be repaired independently', () => {
  const source = box(point(0, 0, 0), point(2, 2, 2))
  const solid = boxToMesh(source)
  const legacy = {
    ...solid,
    vertices: [...solid.vertices, point(-2, -2, -2)],
    faces: solid.faces.slice(2),
    wires: [[0, 8]]
  }
  const original = structuredClone(legacy)
  const first = closeMiningBoundary(legacy)
  assert.equal(first.ok, true, first.error)
  assert.equal(first.incomplete, true)
  assert.equal(first.geometry.faces.length, 5)
  assert.deepEqual(first.geometry.wires, legacy.wires)
  const unwired = removeLooseMiningWires(first.geometry)
  assert.equal(unwired.ok, true, unwired.error)
  assert.equal(unwired.incomplete, true)
  assert.deepEqual(unwired.geometry.vertices, solid.vertices)
  assert.deepEqual(unwired.geometry.faces, first.geometry.faces)
  const final = closeMiningBoundary(unwired.geometry)
  assert.equal(final.ok, true, final.error)
  assert.equal(final.incomplete, false)
  assert.deepEqual(runsOf(final.geometry), runsOf(source))
  assert.deepEqual(legacy, original)
})

test('face E snaps and extends the entire concave footprint; edge E keeps shared indices and diagonals', () => {
  const concave = prism([[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]])
  const original = structuredClone(concave)
  const face = extrudeMiningElement(concave, { kind: 'face', index: 1 }, point(0, 0, 1.7))
  assert.equal(face.ok, true, face.error)
  assert.deepEqual(concave, original)
  assert.deepEqual(runsOf(face.geometry), runsOf(prism(
    [[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]], 3
  )))
  assert.ok(face.geometry.faces.every(({ triangles }) => triangles.length))

  const source = box(point(0, 0, 0), point(2, 2, 2))
  const element = { kind: 'edge', vertices: [5, 6] }
  const originalMesh = boxToMesh(source)
  const originalTriangles = triangulateMiningFaces(originalMesh)
  const preview = previewMiningExtrusion(source, element, point(1.2, 0, 0), originalTriangles)
  const edge = extrudeMiningElement(source, element, point(1.2, 0, 0))
  assert.equal(edge.ok, true, edge.error)
  assert.deepEqual(edge.geometry.vertices, preview.vertices)
  assert.deepEqual(edge.geometry.faces.map((face) => face.vertices), originalMesh.faces.map((face) => face.vertices))
  assert.deepEqual(triangulateMiningFaces(edge.geometry), originalTriangles)
  assert.ok(cells(runsOf(edge.geometry)).some(({ x }) => x === 3))
  assert.equal(extrudeMiningElement(source, element, point(0.3, 0, 0)).ok, false)
  assert.equal(extrudeMiningElement(source, element, point(-5, 0, 0)).ok, false)
})

test('vertex E intentionally opens a draft, tips can be removed, and F fills ordered simple boundaries', () => {
  const source = box(point(0, 0, 0), point(1, 1, 1))
  const tip = extrudeMiningElement(source, { kind: 'vertex', index: 6 }, point(0, 0, 2))
  assert.equal(tip.ok, true, tip.error)
  assert.equal(tip.incomplete, true)
  assert.deepEqual(tip.geometry.wires, [[6, 8]])
  assert.equal(validateMiningGeometry([shape(tip.geometry)]).status, 'incomplete')
  const removed = removeMiningWireTip(tip.geometry, 8)
  assert.equal(removed.ok, true, removed.error)
  assert.deepEqual(runsOf(removed.geometry), runsOf(source))

  const concave = prism([[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]])
  const open = {
    ...concave,
    faces: concave.faces.filter((_, index) => index !== 1),
    wires: [[6, 7], [7, 8]]
  }
  const fill = fillMiningFace(open, [6, 7, 8, 9, 10, 11])
  assert.equal(fill.ok, true, fill.error)
  assert.equal(fill.incomplete, false)
  assert.deepEqual(fill.geometry.wires, [])
  assert.deepEqual(runsOf(fill.geometry), runsOf(concave))
  for (const boundary of [[6, 7, 7], [6, 8, 7, 11], [6, 7, 1, 8]])
    assert.equal(fillMiningFace(open, boundary).ok, false)
  assert.equal(fillMiningFace(concave, [6, 7, 8, 9, 10, 11]).ok, false)
})

test('canonical policy-independent union and Keep subtraction enforce distinct Mine and area limits', () => {
  const a = box(point(-4, 0, 0), point(2, 0, 0))
  const b = box(point(2, 0, 0), point(5, 0, 0))
  const result = validateMiningGeometry([shape(b, 'b', ['mod:ore']), shape(a, 'a')], [
    point(2, 0, 0), point(2, 0, 0), point(-4, 0, 0), point(5, 0, 0), point(4, 0, 1)
  ])
  assert.deepEqual(result.unionRuns, [{ y: 0, z: 0, min_x: -4, max_x: 5 }])
  assert.deepEqual(result.byShapeId.get('b'), geometryBoxRuns(b))
  assert.deepEqual(result.areaRuns, [
    { y: 0, z: 0, min_x: -3, max_x: 1 }, { y: 0, z: 0, min_x: 3, max_x: 4 }
  ])
  assert.deepEqual(subtractMiningPoints(result.areaRuns, [point(0, 0, -1), point(2, 0, 0)]), result.areaRuns)
  const large = validateMiningGeometry([shape(box(point(0, 0, 0), point(65_535, 0, 0)))])
  assert.equal(large.status, 'valid')
  assert.match(large.mineError, /16,384/)
  assert.equal(large.areaError, '')
  const tooManyRuns = validateMiningGeometry([shape(box(point(0, 0, 0), point(0, 0, 16_384)))])
  assert.match(tooManyRuns.areaError, /16,384 runs/)
  const kept = validateMiningGeometry([shape(box(point(0, 0, 0), point(0, 0, 0)))], [point(0, 0, 0)])
  assert.deepEqual(kept.areaRuns, [])
  assert.match(kept.areaError, /isn’t kept/)
})
