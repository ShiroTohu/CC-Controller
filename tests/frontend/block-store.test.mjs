import test from 'node:test'
import assert from 'node:assert/strict'
import { BlockEdits, blockIndex, chunkBlocks, indexedBlock, materializeBlocks, observedNeighbor } from '../../frontend/src/renderer/src/lib/blockStore.ts'
import { effectiveBlockState } from '../../frontend/src/renderer/src/lib/blockState.ts'
import { worldBatchReducer, worldReducer, initialWorld } from '../../frontend/src/renderer/src/lib/worldState.ts'
import { terrainChunks } from '../../frontend/src/renderer/src/lib/terrainMeshing.ts'
import { inferAttachmentState } from '../../frontend/src/renderer/src/lib/terrainAttachments.ts'
import { terrainTypeFilter, worldBlockTypes } from '../../frontend/src/renderer/src/lib/blockTypeFilter.ts'
import { PackedSection } from '../../frontend/src/renderer/src/lib/packedTerrain.ts'
import { packBlocks, unpackBlocks } from '../../frontend/src/renderer/src/lib/terrainWorkerBlocks.ts'
const cell = (x,y=63,z=0,name='stone') => ({x,y,z,name,direction:null})

test('one changed cell copies only its chunk, leaving prior snapshots immutable', () => {
  const blocks=[cell(0),cell(1),cell(16),cell(1000)]
  const before=blockIndex(blocks), edit=new BlockEdits(before)
  edit.set(cell(1,63,0,'dirt'));edit.set(cell(0,63,0,'dirt'))
  const after=edit.commit()
  assert.notEqual(after.chunks,before.chunks)
  assert.notEqual(after.chunks.get('0,3,0'),before.chunks.get('0,3,0'))
  assert.equal(after.chunks.get('1,3,0'),before.chunks.get('1,3,0'))
  assert.equal(after.chunks.get('62,3,0'),before.chunks.get('62,3,0'))
  assert.equal(indexedBlock(before,blocks[1]).name,'stone')
  assert.equal(indexedBlock(after,blocks[1]).name,'dirt')
  assert.equal(after.parentVersion,before.version)
  assert.deepEqual(Object.keys(after.parentVersion),[], 'Version marker must not retain the prior index')
  assert.deepEqual([...after.changed],['0,3,0'])
  assert.throws(() => edit.set(cell(2)),/committed/)
})

test('negative and world-border coordinates have distinct chunk-local addresses', () => {
  const blocks=[cell(-1,-64,-1),cell(-17,-64,-1),cell(30000000,319,-30000000),cell(0,0,0)]
  const index=blockIndex(blocks)
  for(const block of blocks) assert.equal(indexedBlock(index,block),block)
  assert.equal(index.size,4)
  assert.equal(materializeBlocks(index).length,4)
})

test('versioned section replacement preserves unrelated cells and drops omitted blocks', () => {
  const original = [cell(-2), cell(-1), cell(16)]
  const before = blockIndex(original)
  const unchanged = new BlockEdits(before)
  unchanged.replaceChunk('-1,3,0', [{ ...original[1] }, { ...original[0] }])
  assert.equal(unchanged.commit(), before)

  const edits = new BlockEdits(before)
  edits.replaceChunk('-1,3,0', [cell(-2, 63, 0, 'dirt')])
  const after = edits.commit()
  assert.deepEqual([...after.changed], ['-1,3,0'])
  assert.equal(after.chunks.get('1,3,0'), before.chunks.get('1,3,0'))
  assert.equal(indexedBlock(after, original[0]).name, 'dirt')
  assert.equal(indexedBlock(after, original[1]), undefined)
  assert.equal(indexedBlock(before, original[1]), original[1])
  assert.equal(after.size, 2)

  const remove = new BlockEdits(after)
  remove.replaceChunk('-1,3,0', [])
  assert.deepEqual(materializeBlocks(remove.commit()), [original[2]])
})

test('scanned turtles become unknown terrain in snapshots, section loads, and live observations', () => {
  const normal = cell(0, 63, 0, 'computercraft:turtle_normal')
  const advanced = cell(1, 63, 0, 'computercraft:turtle_advanced')
  const stone = cell(2)
  const device = { id: 7, x: 0, y: 63, z: 0, type: 'turtle' }
  const snapshot = worldReducer(initialWorld, {
    message: 'snapshot',
    data: { computers: [device], blocks: [cell(0), normal, advanced, stone], logs: [] }
  })
  assert.deepEqual(snapshot.blocks, [stone])
  assert.deepEqual(snapshot.computers, [device])

  const edits = new BlockEdits(blockIndex([cell(0), cell(1, 63, 0, 'minecraft:air')]))
  edits.replaceChunk('0,3,0', [normal, advanced, stone])
  const versioned = edits.commit()
  assert.equal(observedNeighbor(versioned, normal), undefined)
  assert.equal(observedNeighbor(versioned, advanced), undefined)
  assert.deepEqual(materializeBlocks(versioned), [stone])

  const updated = worldReducer(snapshot, { message: 'block', data: { ...normal, x: stone.x } })
  assert.equal(observedNeighbor(blockIndex(updated.blocks), stone), undefined)
  assert.deepEqual(updated.computers, [device])
})

test('packed sections share styles and preserve exact observations through filtering and worker transfer', () => {
  const slab = {
    ...cell(-16, -64, 0, 'minecraft:oak_slab'),
    state: { type: 'bottom', waterlogged: false },
    manual_state: { type: 'top' }
  }
  const edits = new BlockEdits(blockIndex([]))
  edits.replaceChunk('-1,-4,0', [slab, { ...slab, x: -15 }, cell(-14, -64)], [3])
  edits.replaceChunk('4,-4,0', [cell(64, -64)])
  const world = edits.commit()
  const packed = world.chunks.get('-1,-4,0')
  assert.ok(packed instanceof PackedSection)
  assert.equal(packed.palette.length, 2)
  assert.equal(packed.data.byteLength, 12)
  assert.deepEqual(indexedBlock(world, slab), slab)
  assert.equal(observedNeighbor(world, cell(-13, -64)), null)
  assert.equal(observedNeighbor(world, cell(-12, -64)), undefined)
  assert.deepEqual(worldBlockTypes(world), [['minecraft:oak_slab', 2], ['stone', 2]])

  const split = terrainTypeFilter(['minecraft:oak_slab'])
  const filtered = split(world)
  assert.deepEqual(indexedBlock(filtered.solid, slab), slab)
  assert.equal(observedNeighbor(filtered.solid, cell(-14, -64)), undefined)
  assert.equal(observedNeighbor(filtered.solid, cell(-13, -64)), null)
  assert.equal(indexedBlock(filtered.faded, cell(-14, -64)).name, 'stone')
  const replace = new BlockEdits(world)
  replace.replaceChunk('-1,-4,0', [{ ...slab, manual_state: null }])
  const next = split(replace.commit())
  assert.equal(next.faded.chunks.get('4,-4,0'), filtered.faded.chunks.get('4,-4,0'))
  assert.equal(next.faded.parentVersion, filtered.faded.version)
  assert.equal(indexedBlock(next.solid, slab).manual_state, null)

  const [, origin, encoded, palette] = packBlocks(1, packed)
  assert.notEqual(encoded.buffer, packed.data.buffer)
  assert.deepEqual(unpackBlocks(origin, encoded, palette), [slab, { ...slab, x: -15 }, cell(-14, -64)])
})

test('section air observations resolve unknown neighbors without adding rendered blocks', () => {
  const support = cell(-17)
  const index = blockIndex([support])
  const point = cell(-16)
  assert.equal(observedNeighbor(index, point), undefined)
  const edits = new BlockEdits(index)
  // y=63 is level 15 inside its section; x=-16 is local 0.
  edits.replaceChunk('-1,3,0', [], [15 << 4])
  const observed = edits.commit()
  assert.equal(observedNeighbor(observed, point), null)
  assert.equal(indexedBlock(observed, point), undefined)
  assert.equal(observedNeighbor(index, point), undefined)
  assert.deepEqual([...observed.changed], ['-1,3,0'])
  assert.deepEqual(materializeBlocks(observed), [support])

  const placed = new BlockEdits(observed)
  placed.set(point)
  assert.equal(observedNeighbor(placed.commit(), point), point)
  const forgotten = new BlockEdits(observed)
  forgotten.replaceChunk('-1,3,0', [])
  assert.equal(observedNeighbor(forgotten.commit(), point), undefined)
})

test('manual block state is used for rendering without discarding observation provenance', () => {
  const slab = { ...cell(1, 63, 0, 'minecraft:oak_slab'), state: { type: 'bottom', waterlogged: false } }
  const manual = { ...slab, manual_state: { type: 'top' } }
  const start = { ...initialWorld, blocks: [slab] }
  const edited = worldReducer(start, { message: 'block', data: manual })
  assert.notEqual(edited.blocks, start.blocks)
  assert.deepEqual(effectiveBlockState(edited.blocks[0]), { type: 'top', waterlogged: false })
  assert.equal(edited.blocks[0].state, slab.state)

  const confirmed = { ...slab, state: { ...slab.state, type: 'top' } }
  const observed = worldReducer(edited, { message: 'block', data: confirmed })
  assert.notEqual(observed.blocks, edited.blocks)
  assert.equal(observed.blocks[0].manual_state, undefined)
  assert.deepEqual(effectiveBlockState(observed.blocks[0]), effectiveBlockState(manual))
})

test('observed air across a chunk edge refreshes the one viable attachment orientation', () => {
  const torch = cell(15, 63, 8, 'minecraft:wall_torch')
  const support = cell(14, 63, 8, 'minecraft:stone')
  const missing = cell(16, 63, 8, 'minecraft:air')
  const original = [
    torch, support, cell(15, 63, 7, 'minecraft:air'), cell(15, 63, 9, 'minecraft:air')
  ]
  const before = terrainChunks(original)
  const edits = new BlockEdits(blockIndex(original))
  edits.set(missing)
  const index = edits.commit()
  const after = terrainChunks(materializeBlocks(index), before)
  assert.notEqual(after.get('0,3,0'), before.get('0,3,0'))
  assert.equal(before.get('0,3,0').air.has('16,63,8'), false)
  assert.equal(after.get('0,3,0').air.has('16,63,8'), true)
  assert.deepEqual(inferAttachmentState(torch, (x, y, z) => observedNeighbor(index, { x, y, z })), {
    facing: 'east'
  })
})

test('empty chunk removal/reinsertion matches individual reducer events', () => {
  const events=[
    {message:'block',data:cell(-1)}, {message:'block',data:cell(16)},
    {message:'block',data:cell(-1,63,0,'minecraft:air')},
    {message:'block',data:cell(-2)}
  ]
  const combined=worldBatchReducer(initialWorld,events)
  assert.deepEqual(combined,events.reduce(worldReducer,initialWorld))
  assert.equal(blockIndex(combined.blocks).size,2)
})

test('chunk arrays are reused, and skipped renderer revisions recover safely', () => {
  const blocks=[cell(0),cell(16),cell(1000)]
  const index=blockIndex(blocks), cells=index.chunks.get('62,3,0')
  assert.equal(chunkBlocks(cells),chunkBlocks(cells))
  const previous=terrainChunks(blocks)
  const first=worldReducer({...initialWorld,blocks},{message:'block',data:cell(0,63,0,'dirt')})
  const second=worldReducer(first,{message:'block',data:cell(16,63,0,'dirt')})
  const next=terrainChunks(second.blocks,previous)
  assert.equal(next.get('62,3,0'),previous.get('62,3,0'))
  assert.equal(next.get('0,3,0').blocks[0].name,'dirt')
  assert.equal(next.get('1,3,0').blocks[0].name,'dirt')
})

test('warm single-cell updates never reread unrelated world coordinates or regroup the flat array', () => {
  const blocks=[cell(0),cell(16),cell(1000)]
  const previous=terrainChunks(blocks)
  Object.defineProperty(blocks[2],'x',{get(){throw new Error('Unrelated cell was revisited')}})
  const next=worldReducer({...initialWorld,blocks},{message:'block',data:cell(0,63,0,'dirt')})
  Object.defineProperty(next.blocks,Symbol.iterator,{value(){throw new Error('Whole map was regrouped')}})
  const chunks=terrainChunks(next.blocks,previous)
  assert.equal(chunks.get('62,3,0'),previous.get('62,3,0'))
  assert.equal(chunks.get('0,3,0').blocks[0].name,'dirt')
})

test('reset and snapshot discard index state from the previous authorized view', () => {
  const old=worldReducer(initialWorld,{message:'block',data:cell(1000)})
  const reset=worldReducer(old,{message:'reset',data:{}})
  assert.equal(blockIndex(reset.blocks).size,0)
  const next=worldBatchReducer(old,[{message:'snapshot',data:{computers:[],blocks:[cell(0)],logs:[]}}, {message:'block',data:cell(1)}])
  assert.equal(indexedBlock(blockIndex(next.blocks),cell(1000)),undefined)
  assert.equal(blockIndex(next.blocks).size,2)
})
