import { Box3, Frustum, Matrix4 } from 'three'
import type { Camera, InstancedMesh, Mesh, Object3D } from 'three'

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
    new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  )
  const bounds = new Box3()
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
    if (object.userData.viewportKind === 'blocks' && (object as InstancedMesh).isInstancedMesh) {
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
