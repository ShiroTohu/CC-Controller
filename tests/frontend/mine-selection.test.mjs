import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyMineBrush,
  assessMineSelection,
  createMineSelection,
  cubeBoundsError,
  cubePolicyError,
  cubeSize,
  emptyMineSelection,
  emptyMiningDraftStore,
  miningDraftStorageKey,
  miningDraftUndoConflict,
  miningEditDraftId,
  newMineCuboid,
  restoreMiningDraftStore,
  undoMiningDraftGeometry,
  withMiningDraftShapes
} from '../../frontend/src/renderer/src/lib/mineSelection.ts'
import {
  boxToMesh,
  extrudeMiningElement,
  fillMiningFace,
  loopCutBoxes,
  validateMiningGeometry
} from '../../frontend/src/renderer/src/lib/miningGeometry.ts'

const point = (x, y = 63, z = -1) => ({ x, y, z })
const block = (x, name) => ({ ...point(x), name, direction: null })
const cube = (x1, x2, block_types = null) => ({
  lower: point(x1),
  upper: point(x2),
  block_types
})

test('previews are block-aligned and have inclusive, independently measured axes', () => {
  const box = newMineCuboid(point(-0.8, 319))
  assert.deepEqual(box.lower, point(-2, 317, -2))
  assert.deepEqual(box.upper, point(0, 319, 0))
  assert.equal(cubeSize(box, 'y'), 3)
  assert.equal(cubeBoundsError(box), '')
  assert.notEqual(cubeBoundsError(cube(2, 1)), '')
  assert.notEqual(cubeBoundsError(cube(0, 16_384)), '')
  assert.notEqual(cubePolicyError(cube(0, 0, [])), '')
  assert.equal(cubePolicyError(cube(0, 0, ['mod:ore/a'])), '')
})

test('coverage deduplicates overlaps and evaluates each cube policy separately', () => {
  const selection = {
    ...emptyMineSelection,
    cuboids: [cube(-3, -1, ['minecraft:stone']), cube(-2, 0, ['minecraft:dirt'])],
    painted: [{ ...point(-3), block_type: 'minecraft:stone' }],
    keep: [point(-1)]
  }
  const blocks = [
    block(-3, 'minecraft:stone'),
    block(-2, 'minecraft:dirt'),
    block(-1, 'minecraft:stone')
  ]
  assert.deepEqual(assessMineSelection(selection, blocks), {
    error: '',
    volume: 4,
    mapped: 2,
    unmapped: 1
  })
  assert.match(
    assessMineSelection(
      { ...emptyMineSelection, cuboids: [cube(0, 10_000), cube(50_000, 60_000)] },
      []
    ).error,
    /Combined cubes/
  )
})

test('paint preserves sampled type, Keep overrides inclusion, and erasing Keep restores paint', () => {
  const picked = block(-9, 'mod:ore')
  let { selection } = applyMineBrush(emptyMineSelection, 'paint', picked)
  assert.deepEqual(selection.painted, [{ ...point(-9), block_type: 'mod:ore' }])
  assert.equal(assessMineSelection(selection, [picked]).mapped, 1)
  assert.equal(assessMineSelection(selection, [block(-9, 'minecraft:stone')]).mapped, 0)
  ;({ selection } = applyMineBrush(selection, 'keep', picked))
  assert.match(assessMineSelection(selection, [picked]).error, /isn’t kept/)
  ;({ selection } = applyMineBrush(selection, 'keep', picked))
  assert.equal(selection.keep.length, 0)
  ;({ selection } = applyMineBrush(selection, 'paint', picked))
  assert.equal(selection.painted.length, 0)
})

const draft = (id, shapes = []) => ({
  id, name: `Mining job ${id}`, shapes, painted: [], keep: [], include_unmapped: true
})
const box = (x1, x2) => ({ kind: 'box', lower: point(x1), upper: point(x2) })
const shape = (id, geometry, block_types = null) => ({ id, geometry, block_types })

test('Mine compilation preserves box and mesh policies, Paint, Keep, and bounds to the current revision', () => {
  const current = {
    ...draft('a', [
      shape('box', box(-2, -1), ['mod:stone']),
      shape('mesh', boxToMesh(box(-1, 1)), ['mod:dirt'])
    ]),
    painted: [{ ...point(4), block_type: 'mod:ore' }],
    keep: [point(0)],
    include_unmapped: false
  }
  const result = validateMiningGeometry(current.shapes, current.keep)
  const { selection, error } = createMineSelection(current, result)
  assert.equal(error, '')
  assert.deepEqual(selection, {
    cuboids: [cube(-2, -1, ['mod:stone'])],
    run_shapes: [{
      runs: [{ y: 63, z: -1, min_x: -1, max_x: 1 }],
      block_types: ['mod:dirt']
    }],
    painted: current.painted,
    keep: current.keep,
    include_unmapped: false
  })
  assert.deepEqual(result.areaRuns, [
    { y: 63, z: -1, min_x: -2, max_x: -1 },
    { y: 63, z: -1, min_x: 1, max_x: 1 }
  ])
  assert.deepEqual(assessMineSelection(selection, [
    block(-2, 'mod:stone'), block(-1, 'mod:dirt'), block(0, 'mod:dirt'), block(4, 'mod:stale')
  ]), { error: '', volume: 4, mapped: 2, unmapped: 1 })
  assert.equal(createMineSelection({ ...current, shapes: [...current.shapes] }, result).selection, null)
  assert.equal(createMineSelection({ ...current, keep: [] }, result).selection, null)
})

test('Edit remembers only eligible drafts and treats exactly two like three or more', () => {
  const a = draft('a')
  const b = draft('b')
  const c = draft('c')
  assert.equal(miningEditDraftId([], 'a'), null)
  assert.equal(miningEditDraftId([a], 'b'), 'a')
  for (const drafts of [[a, b], [a, b, c]]) {
    assert.equal(miningEditDraftId(drafts, 'b'), 'b')
    assert.equal(miningEditDraftId(drafts, 'confirmed-or-missing'), null)
    assert.equal(miningEditDraftId(drafts, null), null)
  }
})

test('storage keys isolate controller, account, world and dimension and restore validates siblings', () => {
  const scope = { controller: 'http://controller', accountId: 12, worldId: 7, dimension: 'minecraft:nether' }
  const key = miningDraftStorageKey(scope)
  for (const change of [
    { controller: 'https://controller' }, { accountId: 13 }, { worldId: 8 }, { dimension: 'minecraft:overworld' }
  ]) assert.notEqual(miningDraftStorageKey({ ...scope, ...change }), key)
  assert.equal(miningDraftStorageKey({ ...scope, accountId: '12', worldId: '7' }), key)
  const saved = {
    ...draft('a', [shape('stable', box(-2, 2), ['mod:ore'])]),
    painted: [{ ...point(-2), block_type: 'mod:ore' }],
    keep: [point(2)],
    include_unmapped: false
  }
  const store = restoreMiningDraftStore(JSON.stringify({
    version: 1,
    drafts: [saved, { ...saved, id: 'bad', painted: [{ ...point(0), block_type: 'invalid' }] }],
    rememberedId: 'bad'
  }))
  assert.deepEqual(JSON.parse(JSON.stringify(store.drafts)), [saved])
  assert.equal(store.rememberedId, null)
  assert.deepEqual(restoreMiningDraftStore('{"version":0}'), emptyMiningDraftStore())
  assert.deepEqual(restoreMiningDraftStore('{malformed'), emptyMiningDraftStore())
})

test('E then F persists only one topology snapshot and can undo an open fill after reload', () => {
  const wire = {
    kind: 'mesh',
    vertices: [point(0), point(1)],
    faces: [],
    wires: [[0, 1]]
  }
  const original = draft('draft', [shape('stable-shape', wire, ['mod:old'])])
  const extended = extrudeMiningElement(wire, { kind: 'vertex', index: 1 }, { x: 0, y: 1, z: 0 })
  assert.equal(extended.ok, true, extended.error)
  let current = withMiningDraftShapes(original, [shape('stable-shape', extended.geometry, ['mod:old'])])
  const fill = fillMiningFace(current.shapes[0].geometry, [0, 1, 2])
  assert.equal(fill.ok, true, fill.error)
  assert.equal(fill.incomplete, true)
  current = withMiningDraftShapes(current, [shape('stable-shape', fill.geometry, ['mod:changed'])])
  assert.deepEqual(current.shapes[0].geometry.wires, [])
  const store = restoreMiningDraftStore(JSON.stringify({
    version: 1,
    drafts: [current],
    rememberedId: current.id
  }))
  const loaded = store.drafts[0]
  assert.equal(store.rememberedId, original.id)
  const incomplete = validateMiningGeometry(loaded.shapes, loaded.keep)
  assert.equal(incomplete.status, 'incomplete')
  assert.equal(incomplete.unionRuns, undefined)
  assert.equal(createMineSelection(loaded, incomplete).selection, null)
  const undone = undoMiningDraftGeometry(loaded)
  assert.equal(undone.shapes[0].id, 'stable-shape')
  assert.deepEqual(undone.shapes[0].geometry.wires, [[0, 1], [1, 2]])
  assert.deepEqual(undone.shapes[0].block_types, ['mod:changed'])
  assert.equal(validateMiningGeometry(undone.shapes).status, 'incomplete')
  assert.equal(undoMiningDraftGeometry(undone), undone)
})

test('geometry Undo preserves a later eyedropper filter and an explicit All policy after storage reload', () => {
  const original = draft('draft', [
    shape('sampled', box(0, 2)),
    shape('all', box(7, 8), ['minecraft:gold_ore'])
  ])
  const extruded = extrudeMiningElement(
    original.shapes[0].geometry,
    { kind: 'face', index: 3 },
    { x: 2, y: 0, z: 0 }
  )
  assert.equal(extruded.ok, true, extruded.error)
  const edited = withMiningDraftShapes(original, [
    { ...original.shapes[0], geometry: extruded.geometry },
    original.shapes[1]
  ])
  const sampled = block(1, 'minecraft:diamond_ore')
  const changed = {
    ...edited,
    name: 'Named after the edit',
    shapes: [
      { ...edited.shapes[0], block_types: [sampled.name] },
      { ...edited.shapes[1], block_types: null }
    ],
    painted: [{ ...point(7), block_type: 'minecraft:deepslate_gold_ore' }],
    keep: [point(2)],
    include_unmapped: false
  }
  const { drafts: [loaded] } = restoreMiningDraftStore(JSON.stringify({
    version: 1, drafts: [changed], rememberedId: changed.id
  }))
  const snapshot = structuredClone(loaded.previousShapes)
  const undone = undoMiningDraftGeometry(loaded)
  assert.deepEqual(loaded.previousShapes, snapshot)
  assert.equal(loaded.shapes[0].geometry.kind, 'mesh')
  assert.deepEqual(undone, {
    ...original,
    name: changed.name,
    shapes: [
      { ...original.shapes[0], block_types: [sampled.name] },
      { ...original.shapes[1], block_types: null }
    ],
    painted: changed.painted,
    keep: changed.keep,
    include_unmapped: false
  })
  const result = validateMiningGeometry(undone.shapes, undone.keep)
  const { selection } = createMineSelection(undone, result)
  assert.deepEqual(selection.cuboids, [cube(0, 2, [sampled.name]), cube(7, 8)])
})

test('Loop Cut Undo after reload blocks broadening a later child filter but permits matching policies', () => {
  const source = shape('source', box(-4, 3))
  const [first, child] = loopCutBoxes(source.geometry, 'x', 1, 1)
  const cut = withMiningDraftShapes(draft('draft', [source]), [
    { ...source, geometry: first },
    shape('child', child)
  ])
  assert.equal(miningDraftUndoConflict(cut), false)
  const filtered = {
    ...cut,
    shapes: [cut.shapes[0], { ...cut.shapes[1], block_types: ['minecraft:diamond_ore'] }]
  }
  const { drafts: [loaded] } = restoreMiningDraftStore(JSON.stringify({
    version: 1, drafts: [filtered], rememberedId: cut.id
  }))
  assert.equal(miningDraftUndoConflict(loaded), true)
  assert.equal(undoMiningDraftGeometry(loaded), loaded)
  const matched = {
    ...loaded,
    shapes: [
      { ...loaded.shapes[0], block_types: ['minecraft:diamond_ore'] },
      loaded.shapes[1]
    ]
  }
  assert.equal(miningDraftUndoConflict(matched), false)
  assert.deepEqual(undoMiningDraftGeometry(matched).shapes, [
    { ...source, block_types: ['minecraft:diamond_ore'] }
  ])
})
