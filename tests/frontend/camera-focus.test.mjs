import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createTurtleFocus, TURTLE_FOCUS_SECONDS } from '../../frontend/src/renderer/src/lib/cameraFocus.ts'
const require=createRequire(new URL('../../frontend/package.json',import.meta.url))
const { PerspectiveCamera, Vector3 }=require('three')
const close=(a,b) => assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`)
function fixture(radius=80) {
  const camera=new PerspectiveCamera()
  camera.position.copy(new Vector3(1,1,1).normalize().multiplyScalar(radius))
  const controls={target:new Vector3(),enableDamping:true,minDistance:0,maxDistance:576,update(){camera.lookAt(this.target)}}
  controls.update()
  return {camera,controls}
}
test('focus eases through intermediate poses and ends close without changing view direction',() => {
  const {camera,controls}=fixture(), start=camera.position.clone(), direction=start.clone().normalize()
  const target=new Vector3(100,63,-20), advance=createTurtleFocus(camera,controls,target)
  assert.ok(camera.position.distanceTo(start)<1e-8)
  advance(0); assert.ok(camera.position.distanceTo(start)<1e-8)
  advance(.5)
  assert.ok(controls.target.distanceTo(target.clone().multiplyScalar(.5))<1e-8)
  close(camera.position.distanceTo(controls.target),44)
  advance(1)
  assert.ok(controls.target.equals(target))
  close(camera.position.distanceTo(target),8)
  assert.ok(camera.position.clone().sub(target).normalize().distanceTo(direction)<1e-8)
  assert.equal(controls.enableDamping,true)
  assert.equal(TURTLE_FOCUS_SECONDS,.8)
})
test('focus never zooms out when already close, and clamps progress',() => {
  const {camera,controls}=fixture(3), target=new Vector3(10,63,20)
  const advance=createTurtleFocus(camera,controls,target)
  advance(2);close(camera.position.distanceTo(target),3)
  advance(-1);close(camera.position.length(),3)
  assert.ok(controls.target.equals(new Vector3()))
})
test('new focus requests retarget from the current animated pose without jumping',() => {
  const {camera,controls}=fixture()
  createTurtleFocus(camera,controls,new Vector3(20,63,0))(.4)
  const position=camera.position.clone(), target=controls.target.clone()
  const next=createTurtleFocus(camera,controls,new Vector3(-30,63,50))
  next(0)
  assert.ok(camera.position.distanceTo(position)<1e-8)
  assert.ok(controls.target.distanceTo(target)<1e-8)
  next(1);assert.ok(controls.target.equals(new Vector3(-30,63,50)))
})
test('drains leftover drag inertia without changing the initial visible pose',() => {
  const {camera,controls}=fixture(), position=camera.position.clone()
  let inertia=true
  controls.update=() => {if(!controls.enableDamping && inertia){camera.position.x+=20;controls.target.x+=5;inertia=false}camera.lookAt(controls.target)}
  createTurtleFocus(camera,controls,new Vector3(20,63,0))(0)
  assert.ok(camera.position.distanceTo(position)<1e-8)
  assert.ok(controls.target.equals(new Vector3()))
})
test('degenerate camera offset remains finite',() => {
  const {camera,controls}=fixture(0)
  createTurtleFocus(camera,controls,new Vector3(1,63,2))(1)
  assert.ok(camera.position.toArray().every(Number.isFinite))
  close(camera.position.distanceTo(controls.target),8)
})
