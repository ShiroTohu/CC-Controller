import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { advanceTurtlePreview, TURTLE_PREVIEW_CAMERA, TURTLE_PREVIEW_FPS, TURTLE_PREVIEW_TURN_SECONDS } from '../../frontend/src/renderer/src/lib/turtlePreview.ts'

test('decorative preview makes one slow revolution in 30 seconds', () => {
  let yaw = Math.PI
  for(let i=0;i<TURTLE_PREVIEW_FPS*TURTLE_PREVIEW_TURN_SECONDS;i++) yaw=advanceTurtlePreview(yaw,1/TURTLE_PREVIEW_FPS)
  assert.ok(Math.abs(yaw-Math.PI)<1e-8)
  assert.equal(TURTLE_PREVIEW_FPS,30)
})

test('preview speed is frame-rate independent and does not catch up after a pause', () => {
  let slow=0,fast=0
  for(let i=0;i<30;i++) slow=advanceTurtlePreview(slow,1/30)
  for(let i=0;i<60;i++) fast=advanceTurtlePreview(fast,1/60)
  assert.ok(Math.abs(slow-fast)<1e-8)
  assert.equal(advanceTurtlePreview(0,100),advanceTurtlePreview(0,.1))
  assert.equal(advanceTurtlePreview(1,-1),1)
})

test('compact camera tightly frames the actual model through a full spin without clipping', () => {
  const require=createRequire(new URL('../../frontend/package.json',import.meta.url))
  const {Box3,Vector3,Quaternion,Matrix4,PerspectiveCamera}=require('three')
  const bytes=readFileSync(new URL('../../frontend/src/renderer/src/assets/models/turtle.glb',import.meta.url))
  const asset=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString())
  const bounds=new Box3()
  function visit(id,parent) {
    const node=asset.nodes[id]
    const local=node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(new Vector3(...(node.translation||[0,0,0])),new Quaternion(...(node.rotation||[0,0,0,1])),new Vector3(...(node.scale||[1,1,1])))
    const matrix=parent.clone().multiply(local)
    if(node.mesh!==undefined)for(const primitive of asset.meshes[node.mesh].primitives){const a=asset.accessors[primitive.attributes.POSITION];bounds.union(new Box3(new Vector3(...a.min),new Vector3(...a.max)).applyMatrix4(matrix))}
    for(const child of node.children||[])visit(child,matrix)
  }
  for(const node of asset.scenes[asset.scene||0].nodes)visit(node,new Matrix4())
  const size=bounds.getSize(new Vector3()),half=size.clone().multiplyScalar(.9/Math.max(size.x,size.y,size.z)/2)
  const camera=new PerspectiveCamera(TURTLE_PREVIEW_CAMERA.fov,1,.1,10)
  camera.position.set(...TURTLE_PREVIEW_CAMERA.position);camera.lookAt(0,0,0);camera.updateMatrixWorld()
  let largest=0
  for(let angle=0;angle<360;angle++)for(const x of [-half.x,half.x])for(const y of [-half.y,half.y])for(const z of [-half.z,half.z]){
    const p=new Vector3(x,y,z).applyAxisAngle(new Vector3(0,1,0),angle*Math.PI/180).project(camera)
    largest=Math.max(largest,Math.abs(p.x),Math.abs(p.y))
  }
  assert.ok(largest>.9 && largest<.98,`Expected a tight fit with a small margin, got ${largest}`)
})
