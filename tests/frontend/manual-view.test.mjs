import assert from 'node:assert/strict'
import test from 'node:test'
import { manualOcclusionCells } from '../../frontend/src/renderer/src/lib/manualView.ts'
import { filterBlockTypes } from '../../frontend/src/renderer/src/lib/blockTypeFilter.ts'
test('manual view fades obstructing cells, not every block of their type, and restores when exited',()=>{
 const target={x:0,y:63,z:0}
 const blocks=[{name:'minecraft:stone',x:6,y:71,z:6},{name:'minecraft:stone',x:30,y:63,z:30},{name:'minecraft:ore',x:-20,y:63,z:0}]
 const faded=manualOcclusionCells(blocks,target)
 assert.ok(faded.has('6,71,6'))
 assert.ok(!faded.has('30,63,30'))
 const split=filterBlockTypes(blocks,[],faded)
 assert.deepEqual(split.faded,[blocks[0]])
 assert.deepEqual(split.solid,[blocks[1],blocks[2]])
 assert.equal(filterBlockTypes(blocks,[]).solid,blocks)
 assert.deepEqual(filterBlockTypes(blocks,['minecraft:stone'],faded).solid,[blocks[1]])
})
