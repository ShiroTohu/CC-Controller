import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { cameraViewHeight, panCamera, toggleCameraProjection, zoomCamera, numpadNavigation, orbitCamera, dollyCamera, frameCamera, captureCameraPose, restoreCameraPose } from '../../frontend/src/renderer/src/lib/cameraNavigation.ts'
import { createBoundsFocus, createTurtleFocus } from '../../frontend/src/renderer/src/lib/cameraFocus.ts'
import { lookFromCamera, moveFlyCamera } from '../../frontend/src/renderer/src/lib/flyCamera.ts'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { Box3, PerspectiveCamera, Vector3 } = require('three')
function rig() {
  const camera = new PerspectiveCamera(75, 1.5, .1, 1500)
  const target = new Vector3(100, 63, -50)
  camera.position.copy(target).add(new Vector3(30, 40, 50))
  camera.lookAt(target)
  const controls = { object:camera,target,minDistance:1,maxDistance:500,minZoom:.01,maxZoom:10000,
    update() {this.object.lookAt(this.target);this.object.updateMatrixWorld()} }
  return {camera,controls}
}
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`)

test('fly mode looks from a fixed eye and moves the orbit target with the camera', () => {
  const camera = new PerspectiveCamera()
  const target = new Vector3(0, 0, -8)
  lookFromCamera(camera, target, Math.PI / .006, 0)
  close(camera.position.length(), 0)
  close(target.x, 8)
  assert.equal(moveFlyCamera(camera, target, new Set(['KeyW']), .05), true)
  close(camera.position.x, .9)
  close(target.x, 8.9)
  const before = camera.position.clone()
  moveFlyCamera(camera, target, new Set(['Space']), .05)
  close(camera.position.y - before.y, .9)
  assert.equal(moveFlyCamera(camera, target, new Set(['KeyW', 'KeyS']), .05), false)
})

test('animated framing starts from the visible pose and reaches the fitted bounds in both projections', () => {
  for (const orthographic of [false, true]) {
    const perspective = rig()
    const { controls } = perspective
    const camera = orthographic
      ? toggleCameraProjection(perspective.camera, perspective.camera, controls, 1.5)
      : perspective.camera
    const bounds = new Box3(new Vector3(-32, 60, 8), new Vector3(-28, 66, 12))
    const start = captureCameraPose(camera, controls)
    frameCamera(camera, controls, bounds)
    const end = captureCameraPose(camera, controls)
    restoreCameraPose(start, controls)

    const advance = createBoundsFocus(camera, controls, bounds)
    assert.ok(camera.position.equals(start.position))
    assert.ok(controls.target.equals(start.target))
    advance(.5)
    assert.ok(controls.target.distanceTo(start.target.clone().lerp(end.target, .5)) < 1e-7)
    close(camera.zoom, (start.zoom + end.zoom) / 2)
    advance(1)
    assert.ok(camera.position.distanceTo(end.position) < 1e-7)
    assert.ok(controls.target.equals(end.target))
    close(camera.zoom, end.zoom)
  }
})

test('vertical zoom preserves target and side, reverses exactly, and respects bounds', () => {
  const {camera,controls} = rig(), position=camera.position.clone(), target=controls.target.clone()
  const distance=camera.position.distanceTo(target), direction=camera.position.clone().sub(target).normalize()
  zoomCamera(camera,controls,-40)
  assert.ok(camera.position.distanceTo(target)<distance)
  assert.ok(camera.position.clone().sub(target).normalize().distanceTo(direction)<1e-8)
  zoomCamera(camera,controls,40)
  assert.ok(camera.position.distanceTo(position)<1e-7)
  zoomCamera(camera,controls,1e6)
  close(camera.position.distanceTo(target),controls.maxDistance)
  zoomCamera(camera,controls,-1e6)
  close(camera.position.distanceTo(target),controls.minDistance)
  assert.ok(controls.target.equals(target))
})

test('screen-space pan moves camera and target together and is reversible in both projections', () => {
  const {camera,controls}=rig()
  const ortho=toggleCameraProjection(camera,camera,controls,1.5)
  for (const current of [ortho,toggleCameraProjection(ortho,camera,controls,1.5)]) {
    controls.object=current
    const position=current.position.clone(), target=controls.target.clone(), orientation=current.quaternion.clone()
    panCamera(current,controls,100,-40,800)
    assert.ok(current.position.distanceTo(position)>1)
    assert.ok(current.position.clone().sub(position).distanceTo(controls.target.clone().sub(target))<1e-7)
    assert.ok(current.quaternion.angleTo(orientation)<1e-7)
    panCamera(current,controls,-100,40,800)
    assert.ok(current.position.distanceTo(position)<1e-7)
    assert.ok(controls.target.distanceTo(target)<1e-7)
  }
})

test('projection toggling preserves target-plane framing, viewing direction, layers and zoomed framing', () => {
  const {camera,controls}=rig(), target=controls.target.clone()
  camera.layers.enable(3)
  let current=camera
  for (let count=0;count<8;count++) {
    const height=cameraViewHeight(current,target), direction=current.position.clone().sub(target).normalize()
    current=toggleCameraProjection(current,camera,controls,1.5)
    assert.equal(!!current.isOrthographicCamera,count%2===0)
    close(cameraViewHeight(current,target),height)
    assert.ok(current.position.clone().sub(target).normalize().distanceTo(direction)<1e-7)
    assert.ok(controls.target.equals(target))
    assert.equal(current.layers.mask,camera.layers.mask)
    if (current.isOrthographicCamera) {
      zoomCamera(current,controls,-20)
      assert.ok(cameraViewHeight(current,target)<height)
    }
  }
})

test('orbiting out of Y/top orthographic view does not clip the near half of the grid', () => {
  const {camera,controls}=rig()
  const distance=camera.position.distanceTo(controls.target)
  camera.position.copy(controls.target).add(new Vector3(0,distance,0))
  controls.update()
  const ortho=toggleCameraProjection(camera,camera,controls,1.5)
  const height=cameraViewHeight(ortho,controls.target)
  orbitCamera(ortho,controls,.4,Math.PI/2-.1)
  const horizontal=ortho.position.clone().sub(controls.target).setY(0).normalize()
  const point=controls.target.clone().addScaledVector(horizontal,distance*2)
  assert.ok(point.clone().applyMatrix4(ortho.matrixWorldInverse).z>0,'Regression point lies behind the camera eye but inside the parallel view')
  const projected=point.clone().project(ortho)
  assert.ok(Math.abs(projected.x)<1 && Math.abs(projected.y)<1)
  assert.ok(Math.abs(projected.z)<1,'Grid inside the viewport must remain inside its depth range')
  close(cameraViewHeight(ortho,controls.target),height)
  const perspective=toggleCameraProjection(ortho,camera,controls,1.5)
  close(perspective.near,.1)
  close(perspective.far,1500)
})

test('invalid drag measurements cannot corrupt the camera', () => {
  const {camera,controls}=rig(), position=camera.position.clone()
  zoomCamera(camera,controls,NaN)
  panCamera(camera,controls,1,1,0)
  panCamera(camera,controls,Infinity,1,800)
  assert.ok(camera.position.equals(position))
})

test('turtle focus pans and zooms an orthographic view without changing its viewing side', () => {
  const {camera,controls}=rig()
  const ortho=toggleCameraProjection(camera,camera,controls,1.5)
  const before=cameraViewHeight(ortho,controls.target)
  const side=ortho.position.clone().sub(controls.target).normalize()
  const point=new Vector3(210,63,55)
  createTurtleFocus(ortho,controls,point)(1)
  assert.ok(controls.target.equals(point))
  assert.ok(cameraViewHeight(ortho,controls.target)<before)
  assert.ok(ortho.position.clone().sub(point).normalize().distanceTo(side)<1e-7)
  close(ortho.position.distanceTo(point),8)
})

test('Blender numpad orbit, pan, zoom, projection and framing keys do not claim unrelated keys', () => {
  const event={ctrlKey:false,shiftKey:false,altKey:false,metaKey:false}
  for (const code of ['Numpad2','Numpad4','Numpad6','Numpad8']) {
    assert.equal(numpadNavigation({...event,code}).type,'orbit')
    assert.equal(numpadNavigation({...event,code,ctrlKey:true}).type,'pan')
    assert.equal(numpadNavigation({...event,code,shiftKey:true}),undefined)
  }
  assert.equal(numpadNavigation({...event,code:'Numpad9'}).yaw,Math.PI)
  assert.equal(numpadNavigation({...event,code:'Numpad5'}).type,'projection')
  assert.equal(numpadNavigation({...event,code:'NumpadAdd'}).dy,-20)
  assert.equal(numpadNavigation({...event,code:'NumpadSubtract'}).dy,20)
  assert.deepEqual(numpadNavigation({...event,code:'Home'}),{type:'frame',selected:false})
  assert.deepEqual(numpadNavigation({...event,code:'NumpadDecimal'}),{type:'frame',selected:true})
  for(const code of ['Digit2','Digit5','Equal','Period','Numpad0']) assert.equal(numpadNavigation({...event,code}),undefined)
  for(const flag of ['altKey','metaKey','shiftKey','ctrlKey']) assert.equal(numpadNavigation({...event,code:'Numpad5',[flag]:true}),undefined)
})

test('orbit is reversible, preserves target/zoom, and flips around Minecraft Y-up', () => {
  const {camera,controls}=rig(), start=camera.position.clone(), target=controls.target.clone()
  orbitCamera(camera,controls,Math.PI/12,0)
  orbitCamera(camera,controls,-Math.PI/12,0)
  assert.ok(camera.position.distanceTo(start)<1e-7)
  orbitCamera(camera,controls,Math.PI,0)
  close(camera.position.x-target.x,-(start.x-target.x))
  close(camera.position.y,start.y)
  close(camera.position.z-target.z,-(start.z-target.z))
  assert.ok(controls.target.equals(target))
})

test('dolly translates camera and pivot together, and cancel restores a saved pose', () => {
  const {camera,controls}=rig(), saved=captureCameraPose(camera,controls)
  dollyCamera(camera,controls,-100)
  assert.ok(camera.position.distanceTo(saved.position)>1)
  assert.ok(camera.position.clone().sub(saved.position).distanceTo(controls.target.clone().sub(saved.target))<1e-7)
  close(camera.position.distanceTo(controls.target),saved.position.distanceTo(saved.target))
  restoreCameraPose(saved,controls)
  assert.ok(camera.position.equals(saved.position))
  assert.ok(controls.target.equals(saved.target))
})

test('frame bounds keeps the viewing side and fits content in either projection; empty selection is a no-op', () => {
  const bounds=new Box3(new Vector3(-10,60,-10),new Vector3(40,70,20))
  for(const orthographic of [false,true]) {
    const {camera,controls}=rig()
    const side=camera.position.clone().sub(controls.target).normalize()
    if (orthographic) camera.position.copy(controls.target).addScaledVector(side,2)
    const current=orthographic?toggleCameraProjection(camera,camera,controls,1.5):camera
    controls.object=current
    frameCamera(current,controls,bounds)
    assert.ok(controls.target.equals(bounds.getCenter(new Vector3())))
    assert.ok(current.position.clone().sub(controls.target).normalize().distanceTo(side)<1e-7)
    assert.ok(cameraViewHeight(current,controls.target)>bounds.getSize(new Vector3()).length())
    for (const x of [bounds.min.x,bounds.max.x]) for(const y of [bounds.min.y,bounds.max.y]) for(const z of [bounds.min.z,bounds.max.z]) {
      const projected=new Vector3(x,y,z).project(current)
      assert.ok(Math.abs(projected.x)<=1 && Math.abs(projected.y)<=1 && Math.abs(projected.z)<=1,'Framed corners must be inside the view, not behind the camera')
    }
    const position=current.position.clone()
    frameCamera(current,controls,new Box3())
    assert.ok(current.position.equals(position))
  }
})
