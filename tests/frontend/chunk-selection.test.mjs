import assert from 'node:assert/strict'
import test from 'node:test'
import { chunkAtPoint, chunkCenter, chunkKey, chunkStroke, chunkRectangle, chunkVolumeBuffers, paintChunks, applyChunkBrush, MAX_SELECTED_CHUNKS } from '../../frontend/src/renderer/src/lib/chunkSelection.ts'

test('chunk picking matches the XZ grid edges for positive and negative coordinates', () => {
  for (const [x,z,expected] of [[0,0,{x:0,z:0}],[15,15,{x:0,z:0}],[15.5,15.5,{x:1,z:1}],[-.5,-.5,{x:0,z:0}],[-.500001,-.500001,{x:-1,z:-1}],[-16,-16,{x:-1,z:-1}],[-16.50001,16,{x:-2,z:1}]]) {
    assert.deepEqual(chunkAtPoint(x,z),expected)
  }
  for(const value of [NaN,Infinity,-Infinity]) assert.equal(chunkAtPoint(value,0),null)
})

test('toggle brush flips mixed cells once per delivered segment and preserves filled rectangles', () => {
  const first={x:0,z:0},second={x:1,z:0},current=[first]
  assert.deepEqual(applyChunkBrush(current,[first,second,first,second],'toggle'),[second])
  assert.deepEqual(current,[first])
  assert.deepEqual(applyChunkBrush(current,[first,second],'fill'),[first,second])
  assert.equal(applyChunkBrush(current,[first],'fill'),current)
  assert.deepEqual(applyChunkBrush([second],[first,second],'toggle'),[first])
  const full=Array.from({length:MAX_SELECTED_CHUNKS},(_,x)=>({x,z:0}))
  assert.equal(applyChunkBrush(full,[{x:MAX_SELECTED_CHUNKS,z:0}],'toggle'),full)
})

test('highlight centres align exactly with the existing 16×16 grid squares', () => {
  assert.deepEqual(chunkCenter({x:0,z:0}),[7.5,7.5])
  assert.deepEqual(chunkCenter({x:-1,z:2}),[-8.5,39.5])
  assert.notEqual(chunkKey({x:1,z:23}),chunkKey({x:12,z:3}))
})

test('adjacent chunk columns have only the merged exterior edges down to the bottom block', () => {
  const { fill, lines } = chunkVolumeBuffers([{ x: -1, z: 0 }, { x: 0, z: 0 }], -64.5, 319.5)
  assert.deepEqual(lines.origin, { x: -16.5, y: -64.5, z: -0.5 })
  assert.equal(lines.positions.length, 12 * 6)
  assert.equal(fill.positions.length, 8 * 18) // Four outer walls and two quads per cap.
  const coordinates = (axis) => new Set(lines.positions.filter((_, index) => index % 3 === axis))
  assert.deepEqual(coordinates(0), new Set([0, 32]))
  assert.deepEqual(coordinates(1), new Set([0, 384]))
  assert.deepEqual(coordinates(2), new Set([0, 16]))
})

test('painting adds and right-brush erases without toggling or mutating previous state', () => {
  const first={x:0,z:0},second={x:-1,z:2},current=[first]
  assert.deepEqual(paintChunks(current,[second],false),[first,second])
  assert.equal(paintChunks(current,[first,first],false),current)
  assert.deepEqual(paintChunks(current,[first],true),[])
  assert.equal(paintChunks(current,[second],true),current)
  assert.deepEqual(current,[first])
  const full=Array.from({length:MAX_SELECTED_CHUNKS},(_,x)=>({x,z:0}))
  assert.equal(paintChunks(full,[{x:MAX_SELECTED_CHUNKS,z:0}],false),full)
  assert.equal(paintChunks(full,[first],true).length,MAX_SELECTED_CHUNKS-1)
})

test('fast brush movement fills intervening chunks in every direction', () => {
  assert.deepEqual(chunkStroke({x:-2,z:0},{x:2,z:0}),[-2,-1,0,1,2].map(x=>({x,z:0})))
  assert.deepEqual(chunkStroke({x:0,z:2},{x:0,z:-2}),[2,1,0,-1,-2].map(z=>({x:0,z})))
  assert.deepEqual(chunkStroke({x:-2,z:-2},{x:1,z:1}),[-2,-1,0,1].map(x=>({x,z:x})))
  assert.deepEqual(chunkStroke({x:2,z:2},{x:2,z:2}),[{x:2,z:2}])
  assert.deepEqual(chunkStroke({x:NaN,z:0},{x:2,z:2}),[])
  assert.equal(chunkStroke({x:0,z:0},{x:1000000,z:1000000}).length,1)
})

test('Shift fills every chunk inside an inclusive rectangle, including reverse and negative ranges', () => {
  const filled=chunkRectangle({x:1,z:1},{x:-1,z:-1})
  assert.equal(filled.length,9)
  for(let z=-1;z<=1;z++) for(let x=-1;x<=1;x++) assert.ok(filled.some(chunk=>chunk.x===x && chunk.z===z))
  assert.deepEqual(chunkRectangle({x:-1,z:-1},{x:1,z:1}),filled)
  assert.deepEqual(chunkRectangle({x:0,z:0},{x:0,z:0}),[{x:0,z:0}])
  assert.equal(chunkRectangle({x:0,z:0},{x:63,z:63}).length,MAX_SELECTED_CHUNKS)
  assert.deepEqual(chunkRectangle({x:0,z:0},{x:64,z:64}),[])
  assert.deepEqual(paintChunks(filled,filled,true),[])
})
