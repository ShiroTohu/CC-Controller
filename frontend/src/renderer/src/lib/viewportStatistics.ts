import { Box3, Frustum, Matrix4, Vector3 } from 'three'
import type { Camera, InstancedMesh, Mesh, Object3D } from 'three'
import type { BlockData } from '../components/BlockData'
import { PackedSection } from './packedTerrain.ts'

export interface ViewportStatistics {
  blocks: number
  turtles: number
  vertices: number
}

/** Frustum counts, not occlusion queries. Grid/GUI helpers are deliberately excluded. */
export function countViewportGeometry(scene: Object3D, camera: Camera): ViewportStatistics {
  scene.updateMatrixWorld()
  camera.updateMatrixWorld()
  const frustum = new Frustum().setFromProjectionMatrix(
    new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    camera.coordinateSystem
  )
  const bounds = new Box3()
  const corner = new Vector3()
  const instance = new Matrix4()
  const world = new Matrix4()
  const result = { blocks: 0, turtles: 0, vertices: 0 }
  const meshVisible = (mesh: Mesh) =>
    camera.layers.test(mesh.layers) &&
    (Array.isArray(mesh.material)
      ? mesh.material.some((material) => material.visible)
      : mesh.material.visible)
  const intersects = (mesh: Mesh, matrix: Matrix4) => {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    return (
      !!mesh.geometry.boundingBox &&
      frustum.intersectsBox(bounds.copy(mesh.geometry.boundingBox).applyMatrix4(matrix))
    )
  }

  scene.traverseVisible((object) => {
    if (object.userData.terrainChunk && (object as Mesh).isMesh) {
      const mesh = object as Mesh
      if (!meshVisible(mesh)) return
      const cells = mesh.userData.cellBounds as Box3
      bounds.copy(cells).applyMatrix4(mesh.matrixWorld)
      if (!frustum.intersectsBox(bounds)) return
      const blocks = mesh.userData.blocks as BlockData[] | PackedSection
      const contained = frustum.planes.every((plane) => {
        const { x, y, z } = plane.normal
        corner.set(x < 0 ? bounds.max.x : bounds.min.x, y < 0 ? bounds.max.y : bounds.min.y,
          z < 0 ? bounds.max.z : bounds.min.z)
        return plane.distanceToPoint(corner) >= 0
      })
      if (contained) {
        result.blocks += blocks instanceof PackedSection ? blocks.size : blocks.length
      } else {
        const positions = blocks instanceof PackedSection ? blocks.positions() : blocks
        for (const block of positions) {
          bounds.min.set(block.x - 0.5, block.y - 0.5, block.z - 0.5)
          bounds.max.set(block.x + 0.5, block.y + 0.5, block.z + 0.5)
          if (frustum.intersectsBox(bounds.applyMatrix4(mesh.matrixWorld))) result.blocks++
        }
      }
      if (intersects(mesh, mesh.matrixWorld))
        result.vertices += mesh.geometry.getAttribute('position')?.count || 0
    } else if (
      object.userData.viewportKind === 'blocks' &&
      (object as InstancedMesh).isInstancedMesh
    ) {
      const mesh = object as InstancedMesh
      if (!meshVisible(mesh)) return
      // Spatial terrain groups outside the view need no per-instance work.
      if (
        mesh.boundingBox &&
        !frustum.intersectsBox(bounds.copy(mesh.boundingBox).applyMatrix4(mesh.matrixWorld))
      )
        return
      const vertices = mesh.geometry.getAttribute('position')?.count || 0
      for (let index = 0; index < mesh.count; index++) {
        mesh.getMatrixAt(index, instance)
        world.multiplyMatrices(mesh.matrixWorld, instance)
        if (intersects(mesh, world)) {
          result.blocks++
          result.vertices += vertices
        }
      }
    } else if (object.userData.viewportKind === 'turtle') {
      let visible = false
      object.traverseVisible((child) => {
        const mesh = child as Mesh
        if (!mesh.isMesh || !meshVisible(mesh) || !intersects(mesh, mesh.matrixWorld)) return
        visible = true
        result.vertices += mesh.geometry.getAttribute('position')?.count || 0
      })
      if (visible) result.turtles++
    }
  })
  return result
}
