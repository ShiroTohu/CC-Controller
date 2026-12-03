import assert from 'node:assert/strict'
import test from 'node:test'
import {
  areaCellCount,
  areaVolumeError,
  footprintError,
  mergeExactTargets,
  pinMiningArea,
  snapshotArea
} from '../../frontend/src/renderer/src/lib/miningArea.ts'
import { assessMineSelection } from '../../frontend/src/renderer/src/lib/mineSelection.ts'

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

test('pinned exact region preserves Keep holes and the original draft version', () => {
  const run = (min_x, max_x) => ({ y: -5, z: -2, min_x, max_x })
  const original = {
    draft: { id: 'drift', revision: 4 },
    region: { runs: [run(-4, -3), run(-1, 1)] },
    name: 'Drift'
  }
  const pinned = pinMiningArea(original)
  assert.equal(areaVolumeError(pinned.region), '')
  assert.equal(areaCellCount(pinned.region), 5)
  original.draft.revision++
  original.region.runs[0].max_x++
  assert.equal(pinned.draft.revision, 4)
  assert.deepEqual(pinned.region.runs, [run(-4, -3), run(-1, 1)])
  for (const runs of [
    [run(0, 3), run(4, 4)],
    [run(0, 3), run(2, 4)],
    [run(0, 3), run(-5, -3)]
  ]) assert.match(areaVolumeError({ runs }), /sorted, disjoint/)
  assert.match(areaVolumeError({ runs: [run(2, 1)] }), /invalid/)
  assert.match(areaVolumeError({ runs: [run(-30_000_000, 30_000_000)] }), /65,536/)
  assert.match(areaVolumeError({ runs: [] }), /at least one/)
})

test('Mine reviews combined cuboids and policy-bearing runs without filling gaps or overriding Keep', () => {
  const point = (x) => ({ x, y: -5, z: -2 })
  const legacy = {
    cuboids: [{ lower: point(-3), upper: point(-3), block_types: ['minecraft:stone'] }],
    painted: [{ ...point(2), block_type: 'minecraft:iron_ore' }],
    keep: [point(-1), point(2)],
    include_unmapped: true
  }
  const selection = {
    ...legacy,
    run_shapes: [
      {
        runs: [{ y: -5, z: -2, min_x: -4, max_x: -1 }, { y: -5, z: -2, min_x: 1, max_x: 1 }],
        block_types: ['minecraft:iron_ore']
      }
    ]
  }
  const blocks = [-4, -3, -1, 0, 2].map((x) => ({ ...point(x), name: 'minecraft:iron_ore' }))
  assert.deepEqual(assessMineSelection(selection, blocks), {
    error: '',
    volume: 5,
    mapped: 2,
    unmapped: 2
  })
  assert.match(
    assessMineSelection({ ...selection, run_shapes: [{ ...selection.run_shapes[0], block_types: [] }] }, blocks).error,
    /type/
  )
  assert.equal(assessMineSelection(legacy, blocks).volume, 1)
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
