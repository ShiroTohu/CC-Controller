import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { mergeRectangleSelection, rectangleDeviceIds, selectionRectangle } from '../../frontend/src/renderer/src/lib/rectangleSelection.ts'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { PerspectiveCamera, OrthographicCamera, WebGPUCoordinateSystem } = require('three')
const bounds = {left:100, top:50, width:800, height:600}
const all = {left:100, top:50, right:900, bottom:650}
const row = (id,x,y,z,type='turtle') => ({id,x,y,z,type})

test('rectangle normalizes every drag direction and clamps to the canvas', () => {
  assert.deepEqual(selectionRectangle({x:400,y:300},{x:200,y:100},bounds),{left:200,top:100,right:400,bottom:300})
  assert.deepEqual(selectionRectangle({x:200,y:100},{x:400,y:300},bounds),{left:200,top:100,right:400,bottom:300})
  assert.deepEqual(selectionRectangle({x:120,y:90},{x:-500,y:900},bounds),{left:100,top:90,right:120,bottom:650})
})
test('perspective rectangles select only rendered turtle centres inside the view and clip range', () => {
  const camera = new PerspectiveCamera(60,4/3,.1,100)
  const computers=[row(1,0,0,-10),row(2,1,0,-10),row(3,0,0,10),row(4,0,0,-110),row(5,100,0,-10),row(6,0,0,-10,'computer'),row(7,NaN,0,-10)]
  assert.deepEqual(rectangleDeviceIds(computers,camera,bounds,all),[1,2])
  assert.deepEqual(rectangleDeviceIds(computers,camera,bounds,{left:499,top:349,right:501,bottom:351}),[1])
  assert.deepEqual(rectangleDeviceIds(computers,camera,{...bounds,width:0},all),[])
})
test('orthographic selection matches visible parallel-projection depth, including behind the eye', () => {
  const camera = new OrthographicCamera(-10,10,10,-10,-100,100)
  assert.deepEqual(rectangleDeviceIds([row(1,0,0,50),row(2,0,0,-50),row(3,0,0,150),row(4,20,0,-5)],camera,bounds,all),[1,2])
})
test('WebGPU rectangle selection excludes turtle centers in front of the near plane', () => {
  const camera = new PerspectiveCamera(60, 4 / 3, 2, 100)
  camera.coordinateSystem = WebGPUCoordinateSystem
  camera.updateProjectionMatrix()
  assert.deepEqual(rectangleDeviceIds([row(1, 0, 0, -1.5), row(2, 0, 0, -2.5)], camera, bounds, all), [2])
})
test('ordinary rectangles replace selection while Shift adds, deduplicates, and preserves empty drags', () => {
  const current=[1,7]
  assert.deepEqual(mergeRectangleSelection(current,[2,1],false),[2,1])
  assert.deepEqual(mergeRectangleSelection(current,[2,1],true),[1,7,2])
  assert.deepEqual(mergeRectangleSelection(current,[],false),[])
  assert.deepEqual(mergeRectangleSelection(current,[],true),current)
  assert.deepEqual(current,[1,7])
})
