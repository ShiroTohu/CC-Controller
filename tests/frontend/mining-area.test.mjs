import assert from 'node:assert/strict'
import test from 'node:test'
import {
  areaCellCount,
  areaVolumeError,
  footprintError,
  mergeExactTargets,
  snapshotArea
} from '../../frontend/src/renderer/src/lib/miningArea.ts'

test('selection snapshots preserve negative chunks and holes without tracking later brush edits', () => {
  const chunks = []
  for (let x = -2; x <= 0; x++)
    for (let z = -2; z <= 0; z++)
      if (x !== -1 || z !== -1) chunks.push({ x, z })
  assert.equal(footprintError(chunks, true), '')
  const footprint = snapshotArea(chunks, 63)
  assert.equal(footprint.chunks.length, 8)
  assert.equal(footprint.chunks.some(({ x, z }) => x === -1 && z === -1), false)
  chunks[0].x = 150
  chunks.pop()
  assert.deepEqual(footprint.chunks[0], { x: -2, z: -2 })
  assert.equal(areaCellCount(footprint), 65_536)
  assert.equal(areaVolumeError(footprint), '')
  assert.match(areaVolumeError({ ...footprint, max_y: footprint.max_y + 1 }), /65,536/)
})

test('Quarry needs shared edges; Search allows disconnected footprints', () => {
  const diagonal = [{ x: -1, z: -1 }, { x: 0, z: 0 }]
  assert.match(footprintError(diagonal, true), /connected/)
  assert.equal(footprintError(diagonal), '')
  assert.match(footprintError([]), /at least one/)
  assert.match(footprintError([{ x: 1_875_000, z: 0 }]), /world bounds/)
  assert.match(footprintError([diagonal[0], diagonal[0]]), /duplicate/)
  const single = snapshotArea([diagonal[0]], -64)
  assert.equal(single.min_y, -64)
  assert.match(areaVolumeError({ ...single, min_y: 63, max_y: 62 }), /inclusive/)
  assert.equal(areaCellCount({ ...single, min_y: 63, max_y: 63 }), 256)
})

test('Search transfer is exact, deduplicated, bounded and does not overwrite a changed observation', () => {
  const ore = (x, block_type = 'minecraft:iron_ore') => ({ x, y: -5, z: -2, block_type })
  const before = Array.from({ length: 255 }, (_, x) => ore(x))
  const merged = mergeExactTargets(before, [ore(1), ore(255)])
  assert.equal(merged.targets.length, 256)
  assert.deepEqual(merged.targets.at(-1), ore(255))
  assert.equal(merged.error, '')
  const overflow = mergeExactTargets(before, [ore(255), ore(256)])
  assert.match(overflow.error, /256 exact/)
  assert.equal(overflow.targets, before)
  const conflicting = mergeExactTargets(before, [ore(10, 'minecraft:gold_ore')])
  assert.match(conflicting.error, /Different block types/)
  assert.equal(conflicting.targets, before)
})
