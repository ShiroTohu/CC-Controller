import assert from 'node:assert/strict'
import test from 'node:test'
import { chunkRectangle } from '../../frontend/src/renderer/src/lib/chunkSelection.ts'
import { geometryFromChunks } from '../../frontend/src/renderer/src/lib/miningChunks.ts'
import {
  extrudeMiningElement,
  loopCutLimit,
  miningRunVolume,
  moveMiningShape,
  scaleMiningShape,
  subdivideMiningCuboid,
  validateMiningGeometry
} from '../../frontend/src/renderer/src/lib/miningGeometry.ts'

const overworld = 'minecraft:overworld'
const chunk = (x, z) => ({ x, z })
const point = (x, y, z) => ({ x, y, z })
const validate = (geometry) => validateMiningGeometry([{ id: 'chunk', block_types: null, geometry }])

test('adjacent chunks add one full-height cube that uses the usual geometry tools', () => {
  const result = geometryFromChunks([chunk(-2, -2), chunk(-1, -2)], overworld)
  assert.deepEqual(result, {
    ok: true,
    geometries: [{ kind: 'box', lower: point(-32, -64, -32), upper: point(-1, 319, -17) }]
  })
  const [box] = result.geometries
  assert.equal(validate(box).status, 'oversized')
  assert.deepEqual(moveMiningShape(box, point(1, 0, 0)).lower, point(-31, -64, -32))
  assert.equal(validate(scaleMiningShape(box, 0.05, 'y')).status, 'valid')
  const extruded = extrudeMiningElement(box, { kind: 'face', index: 3 }, point(2, 0, 0))
  assert.equal(extruded.ok, true, extruded.error)
  assert.equal(validate(extruded.geometry).status, 'oversized')
})

test('loop cuts remain available on large chunk cubes without voxelizing them', () => {
  const [box] = geometryFromChunks(chunkRectangle(chunk(0, 0), chunk(63, 63)), overworld).geometries
  assert.ok(loopCutLimit(box, 'y') > 0)
  const cut = subdivideMiningCuboid(box, 'y', 2)
  assert.equal(validate(cut).status, 'oversized')
})

test('irregular chunks preserve concave edges and holes in a single editable shell', () => {
  const elbow = [chunk(0, 0), chunk(1, 0), chunk(1, 1)]
  const ring = chunkRectangle(chunk(0, 0), chunk(2, 2)).filter(({ x, z }) => x !== 1 || z !== 1)
  const twoHoles = chunkRectangle(chunk(0, 0), chunk(4, 2)).filter(
    ({ x, z }) => z !== 1 || (x !== 1 && x !== 3)
  )
  for (const footprint of [elbow, ring, twoHoles]) {
    const result = geometryFromChunks(footprint, overworld)
    assert.equal(result.ok, true, result.error)
    const [mesh] = result.geometries
    assert.equal(mesh.kind, 'mesh')
    assert.equal(validate(mesh).status, 'oversized')
    const flattened = validate(scaleMiningShape(mesh, 1 / 384, 'y'))
    assert.equal(flattened.status, 'valid', flattened.error)
    assert.equal(miningRunVolume(flattened.unionRuns), footprint.length * 256)
    const selected = new Set(footprint.map(({ x, z }) => `${x},${z}`))
    for (const { z, min_x, max_x } of flattened.unionRuns)
      for (let x = min_x; x <= max_x; x++)
        assert.ok(selected.has(`${Math.floor(x / 16)},${Math.floor(z / 16)}`))
  }
})

test('disconnected chunks create separate shapes and invalid selections stay uncommitted', () => {
  const islands = [chunk(0, 0), chunk(1, 1)]
  const result = geometryFromChunks(islands, 'minecraft:the_end')
  assert.deepEqual(result.geometries.map((box) => box.upper), [point(15, 255, 15), point(31, 255, 31)])
  assert.match(geometryFromChunks(islands, overworld, 1).error, /shape slots/)
  assert.match(geometryFromChunks([chunk(1_875_000, 0)], overworld).error, /world bounds/)
  const pinch = chunkRectangle(chunk(0, 0), chunk(2, 2)).filter(({ x, z }) => x !== z || x === 2)
  assert.match(geometryFromChunks(pinch, overworld).error, /corner contacts/)
})
