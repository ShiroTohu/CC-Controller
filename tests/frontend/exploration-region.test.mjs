import assert from 'node:assert/strict'
import test from 'node:test'
import { editExplorationGeometry, explorationDraftRegion, fillBounds } from '../../frontend/src/renderer/src/lib/explorationRegion.ts'
import { geometryFromChunks } from '../../frontend/src/renderer/src/lib/miningChunks.ts'
import { boxToMesh, miningRunVolume, validateMiningGeometry } from '../../frontend/src/renderer/src/lib/miningGeometry.ts'
import { blockIndex, BlockEdits } from '../../frontend/src/renderer/src/lib/blockStore.ts'
import { projectTerrainPreview } from '../../frontend/src/renderer/src/lib/terrainPreview.ts'

const box = { kind: 'box', lower: { x: -4, y: 60, z: -4 }, upper: { x: 3, y: 67, z: 3 } }
const shape = (geometry) => [{ id: 'exploration', geometry, block_types: null }]
const validate = (geometry) => validateMiningGeometry(shape(geometry))

test('exploration reuses exact Loop Cut and Scale operations, including negative coordinates', () => {
  const cut = editExplorationGeometry(box, { shapeId: 'region', kind: 'loop-cut', axis: 'x', cuts: 2 })
  assert.deepEqual(validate(cut).areaRuns, validate(box).areaRuns)
  const scaled = editExplorationGeometry(cut, { shapeId: 'region', kind: 'scale-shape', factor: 0.5, axis: 'y' })
  assert.equal(validate(scaled).status, 'valid')
  assert.equal(miningRunVolume(validate(scaled).areaRuns), 256)
  const moved = editExplorationGeometry(scaled, { shapeId: 'region', kind: 'move-shape', displacement: { x: -16, y: 0, z: 0 } })
  assert.ok(validate(moved).areaRuns.every((run) => run.max_x < -12))
})

test('nonclosed exploration meshes never produce an applicable region', () => {
  const mesh = boxToMesh(box)
  const open = { ...mesh, faces: mesh.faces.slice(1) }
  const result = validate(open)
  assert.equal(result.status, 'incomplete')
  assert.equal(result.areaRuns, undefined)
  assert.equal(explorationDraftRegion(shape(open)).region, null)
  assert.equal(validate(mesh).status, 'valid')
})

test('full-height Pathfinding chunks save as one compact box', () => {
  const created = geometryFromChunks([{ x: -1, z: -1 }], 'minecraft:overworld')
  assert.equal(created.ok, true)
  const [geometry] = created.geometries
  assert.equal(validate(geometry).status, 'oversized')
  const result = explorationDraftRegion(shape(geometry))
  assert.equal(result.error, '')
  assert.deepEqual(result.region, { boxes: [
    { lower: { x: -16, y: -64, z: -16 }, upper: { x: -1, y: 319, z: -1 } }
  ] })
  const cut = editExplorationGeometry(geometry, { shapeId: 'region', kind: 'loop-cut', axis: 'y', cuts: 1 })
  assert.deepEqual(explorationDraftRegion(shape(cut)), result)
})

test('Fill defaults are explicit, bounded and clamped to world height', () => {
  const data = fillBounds({ x: 0, y: -63, z: 0, inventory: { ignored: true } })
  assert.deepEqual(data.seed, { x: 0, y: -63, z: 0 })
  assert.equal(data.lower.y, -64)
  const volume = ['x', 'y', 'z'].reduce((v, axis) => v * (data.upper[axis] - data.lower[axis] + 1), 1)
  assert.ok(volume <= 65536)
})

test('region preview shows the highest known block and updates when it becomes air', () => {
  const stone = { name: 'minecraft:stone', x: -1, y: 15, z: -1, direction: null }
  const grass = { ...stone, name: 'minecraft:grass_block', y: 17 }
  const distant = { ...stone, x: 100 }
  const edits = new BlockEdits(blockIndex([stone, distant]))
  edits.replaceChunk('-1,1,-1', [grass])
  const packed = edits.commit()
  const view = { left: -1.5, top: -1.5, scale: 4, width: 12, height: 12 }
  assert.deepEqual(projectTerrainPreview(packed, view), [{ x: 2, z: 2, block: grass }])

  const removeGrass = new BlockEdits(packed)
  removeGrass.set({ ...grass, name: 'minecraft:air' })
  assert.deepEqual(projectTerrainPreview(removeGrass.commit(), view), [{ x: 2, z: 2, block: stone }])
})

test('zoomed-out region previews collapse nearby columns to one pixel without filling gaps', () => {
  const stone = { name: 'minecraft:stone', x: 0, y: 60, z: 0, direction: null }
  const canopy = { ...stone, name: 'minecraft:oak_leaves', x: 1, y: 72 }
  const sand = { ...stone, name: 'minecraft:sand', x: 31 }
  const view = { left: -8, top: -8, scale: 0.125, width: 6, height: 6 }
  assert.deepEqual(projectTerrainPreview([stone, canopy, sand], view), [
    { x: 1, z: 1, block: canopy },
    { x: 4, z: 1, block: sand }
  ])
})
