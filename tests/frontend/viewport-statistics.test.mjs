import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { countViewportGeometry } from '../../frontend/src/renderer/src/lib/viewportStatistics.ts'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { Scene, Group, PerspectiveCamera, BoxGeometry, MeshBasicMaterial, InstancedMesh, Mesh, Matrix4, WebGPUCoordinateSystem } = require('three')

function fixture() {
  const scene = new Scene()
  const camera = new PerspectiveCamera(75, 1, 0.1, 200)
  const geometry = new BoxGeometry()
  const blocks = new InstancedMesh(geometry, new MeshBasicMaterial(), 2)
  blocks.userData.viewportKind = 'blocks'
  blocks.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, -5))
  blocks.setMatrixAt(1, new Matrix4().makeTranslation(100, 0, -5))
  scene.add(blocks)
  const turtle = new Group()
  turtle.userData.viewportKind = 'turtle'
  turtle.position.set(1, 0, -5)
  turtle.add(new Mesh(geometry, new MeshBasicMaterial()), new Mesh(geometry, new MeshBasicMaterial()))
  scene.add(turtle)
  // Helpers must not inflate either object counts or vertex counts.
  scene.add(new Mesh(geometry, new MeshBasicMaterial()))
  return { scene, camera, blocks, turtle, vertices: geometry.getAttribute('position').count }
}

test('counts visible instances and one turtle with multiple meshes, excluding helpers', () => {
  const { scene, camera, vertices } = fixture()
  assert.deepEqual(countViewportGeometry(scene, camera), { blocks:1, turtles:1, vertices:vertices * 3 })
})

test('updates counts with the camera view instead of using total loaded objects', () => {
  const { scene, camera, vertices } = fixture()
  camera.lookAt(100, 0, -5)
  assert.deepEqual(countViewportGeometry(scene, camera), { blocks:1, turtles:0, vertices })
  camera.lookAt(0, 0, 1)
  assert.deepEqual(countViewportGeometry(scene, camera), { blocks:0, turtles:0, vertices:0 })
})

test('WebGPU statistics use the correct near plane', () => {
  const { scene, camera, vertices } = fixture()
  camera.coordinateSystem = WebGPUCoordinateSystem
  camera.near = 6
  camera.updateProjectionMatrix()
  assert.deepEqual(countViewportGeometry(scene, camera), { blocks: 0, turtles: 0, vertices: 0 })
  camera.near = 4
  camera.updateProjectionMatrix()
  assert.deepEqual(countViewportGeometry(scene, camera), { blocks: 1, turtles: 1, vertices: vertices * 3 })
})

test('respects hidden objects, camera layers, materials and parent transforms', () => {
  const { scene, camera, blocks, turtle, vertices } = fixture()
  blocks.visible = false
  assert.deepEqual(countViewportGeometry(scene, camera), { blocks:0, turtles:1, vertices:vertices * 2 })
  turtle.children[0].material.visible = false
  turtle.children[1].layers.set(1)
  assert.deepEqual(countViewportGeometry(scene, camera), { blocks:0, turtles:0, vertices:0 })
  blocks.visible = true
  scene.position.x = 1000
  assert.deepEqual(countViewportGeometry(scene, camera), { blocks:0, turtles:0, vertices:0 })
})

test('empty world has zero counts', () => {
  assert.deepEqual(countViewportGeometry(new Scene(), new PerspectiveCamera()), { blocks:0, turtles:0, vertices:0 })
})

test('offscreen terrain chunks skip per-instance statistics work', () => {
  const { scene, camera, blocks } = fixture()
  blocks.computeBoundingBox()
  scene.position.x = 1000
  blocks.getMatrixAt = () => { throw new Error('Should cull the whole chunk before visiting instances') }
  assert.deepEqual(countViewportGeometry(scene, camera), { blocks:0, turtles:0, vertices:0 })
})
