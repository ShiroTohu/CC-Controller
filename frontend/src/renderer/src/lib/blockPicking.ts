import { Raycaster } from 'three'
import type { Camera, InstancedMesh, Mesh, Object3D, Vector2, Vector3 } from 'three'
import type { BlockData } from '../components/BlockData'

export function easeBlockOutline(current: Vector3, target: Vector3, delta: number): void {
  current.lerp(target, 1 - Math.exp(-20 * Math.max(0, delta)))
}

/** Pick actual instances, with turtle bodies acting as occluders. Helpers never intercept rays. */
export function createBlockPicker(maxDistance = Infinity) {
  const raycaster = new Raycaster()
  raycaster.far = maxDistance
  const targets: Object3D[] = []
  return (scene: Object3D, camera: Camera, pointer: Vector2): BlockData | null => {
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    targets.length = 0
    const addMesh = (object: Object3D) => {
      const mesh = object as Mesh
      if (!mesh.isMesh) return
      const visible = Array.isArray(mesh.material)
        ? mesh.material.some((material) => material.visible)
        : mesh.material.visible
      if (visible) targets.push(mesh)
    }
    scene.traverseVisible((object) => {
      if (object.userData.viewportKind === 'blocks') addMesh(object)
      else if (object.userData.viewportKind === 'turtle') object.traverseVisible(addMesh)
    })
    raycaster.layers.mask = camera.layers.mask
    raycaster.setFromCamera(pointer, camera)
    const hit = raycaster.intersectObjects(targets, false)[0]
    if (!hit || hit.object.userData.viewportKind !== 'blocks' || hit.instanceId === undefined)
      return null
    const mesh = hit.object as InstancedMesh
    const blocks = mesh.userData.blocks as BlockData[] | undefined
    return blocks?.[hit.instanceId] || null
  }
}
