import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { createBlockPicker, easeBlockOutline } from '../../frontend/src/renderer/src/lib/blockPicking.ts'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { Scene, Group, PerspectiveCamera, OrthographicCamera, BoxGeometry, MeshBasicMaterial, InstancedMesh, Mesh, Matrix4, Vector2, Vector3, WebGPUCoordinateSystem } = require('three')

function fixture() {
  const scene = new Scene()
  const camera = new PerspectiveCamera(75, 1, 0.1, 200)
  const geometry = new BoxGeometry()
  const blocks = new InstancedMesh(geometry, new MeshBasicMaterial(), 2)
  blocks.userData = { viewportKind:'blocks', blocks:[
    {name:'minecraft:stone', x:0, y:0, z:-5},
    {name:'minecraft:stone', x:0, y:0, z:-10}
  ] }
  blocks.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, -5))
  blocks.setMatrixAt(1, new Matrix4().makeTranslation(0, 0, -10))
  scene.add(blocks)
  const center = new Vector2()
  return { scene, camera, geometry, blocks, center }
}

test('picks nearest block instance, including instance zero', () => {
  const { scene, camera, blocks, center } = fixture()
  const pick = createBlockPicker()
  assert.equal(pick(scene, camera, center), blocks.userData.blocks[0])
  assert.equal(pick(scene, camera, new Vector2(0.95, 0.95)), null)
})

test('turtle bodies occlude blocks while grid and outline helpers do not', () => {
  const { scene, camera, geometry, blocks, center } = fixture()
  const pick = createBlockPicker()
  const helper = new Mesh(geometry, new MeshBasicMaterial())
  helper.position.z = -2
  scene.add(helper)
  assert.equal(pick(scene, camera, center), blocks.userData.blocks[0])
  const turtle = new Group()
  turtle.userData.viewportKind = 'turtle'
  turtle.position.z = -3
  turtle.add(new Mesh(geometry, new MeshBasicMaterial()))
  scene.add(turtle)
  assert.equal(pick(scene, camera, center), null)
  turtle.visible = false
  assert.equal(pick(scene, camera, center), blocks.userData.blocks[0])
})

test('resolves current block data after live replacements and removal', () => {
  const { scene, camera, blocks, center } = fixture()
  const pick = createBlockPicker()
  blocks.userData.blocks = [{ name:'mod:renamed_block', x:0, y:0, z:-5 }]
  assert.equal(pick(scene, camera, center).name, 'mod:renamed_block')
  scene.remove(blocks)
  assert.equal(pick(scene, camera, center), null)
})

test('faded terrain cannot be inspected or occlude selected terrain behind it', () => {
  const { scene, camera, geometry, blocks, center } = fixture()
  const faded = new Mesh(geometry, new MeshBasicMaterial({ transparent: true, opacity: 0.1 }))
  faded.position.z = -2
  faded.userData = { viewportKind: 'blocks', blockPickable: false }
  scene.add(faded)
  assert.equal(createBlockPicker()(scene, camera, center), blocks.userData.blocks[0])
  blocks.userData.blockPickable = false
  assert.equal(createBlockPicker()(scene, camera, center), null)
})

test('orthographic picking includes rendered cells behind the eye and excludes clipped cells', () => {
  const {scene,blocks,center}=fixture()
  const camera=new OrthographicCamera(-5,5,5,-5,-100,100)
  blocks.setMatrixAt(0,new Matrix4().makeTranslation(0,0,20))
  blocks.setMatrixAt(1,new Matrix4().makeTranslation(0,0,-10))
  const pick=createBlockPicker(50)
  assert.equal(pick(scene,camera,center),blocks.userData.blocks[0],'Behind-eye cells rendered in parallel projection must be inspectable')
  blocks.setMatrixAt(0,new Matrix4().makeTranslation(0,0,110))
  assert.equal(pick(scene,camera,center),blocks.userData.blocks[1],'Cells outside the near clip plane must not intercept picking')
  blocks.setMatrixAt(1,new Matrix4().makeTranslation(0,0,-60))
  assert.equal(pick(scene,camera,center),null,'Forward picking distance remains bounded')
})

test('WebGPU orthographic picking starts at the actual near plane', () => {
  const { scene, blocks, center } = fixture()
  const camera = new OrthographicCamera(-5, 5, 5, -5, -100, 100)
  camera.coordinateSystem = WebGPUCoordinateSystem
  camera.updateProjectionMatrix()
  blocks.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, 110))
  blocks.setMatrixAt(1, new Matrix4().makeTranslation(0, 0, 20))
  assert.equal(createBlockPicker()(scene, camera, center), blocks.userData.blocks[1])
})

test('respects camera motion, distance, hidden objects and layers', () => {
  const { scene, camera, blocks, center } = fixture()
  assert.equal(createBlockPicker(3)(scene, camera, center), null)
  const pick = createBlockPicker()
  camera.lookAt(0, 0, 1)
  assert.equal(pick(scene, camera, center), null)
  camera.lookAt(0, 0, -1)
  blocks.visible = false
  assert.equal(pick(scene, camera, center), null)
  blocks.visible = true
  blocks.layers.set(1)
  assert.equal(pick(scene, camera, center), null)
})

test('outline eases between blocks without overshoot and independently of frame rate', () => {
  const start = new Vector3(), target = new Vector3(1, 2, 3)
  easeBlockOutline(start, target, 0.05)
  assert.ok(start.x > 0 && start.x < 1, 'must move gradually rather than snap')
  easeBlockOutline(start, target, 0.05)
  const singleFrame = new Vector3()
  easeBlockOutline(singleFrame, target, 0.1)
  assert.ok(start.distanceTo(singleFrame) < 1e-10)
  easeBlockOutline(start, target, 0.5)
  assert.ok(start.distanceTo(target) < 0.001)
  assert.ok(start.x <= target.x && start.y <= target.y && start.z <= target.z)
})
