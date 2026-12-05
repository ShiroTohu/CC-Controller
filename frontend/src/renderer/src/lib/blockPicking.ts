import { Matrix3, Matrix4, Raycaster, Vector3 } from 'three'
import type { Camera, InstancedMesh, Mesh, Object3D, Vector2 } from 'three'
import type { BlockData } from '../components/BlockData'
import { setCameraRay } from './cameraRay.ts'
import { crossPlant } from './terrainPlants.ts'

/** Step just inside the hit face so merged rectangles still select one voxel. */
export function terrainHitCell(
  point: { x: number; y: number; z: number },
  normal: { x: number; y: number; z: number }
): string {
  return (['x', 'y', 'z'] as const)
    .map((axis) => Math.floor(point[axis] - normal[axis] * 1e-5 + 0.5))
    .join(',')
}

export function easeBlockOutline(current: Vector3, target: Vector3, delta: number): void {
  current.lerp(target, 1 - Math.exp(-20 * Math.max(0, delta)))
}

/** Pick the nearest visible terrain block and optionally write the hit face's world-space normal. */
export function createBlockPicker(maxDistance = Infinity) {
  const raycaster = new Raycaster()
  raycaster.far = maxDistance
  const targets: Object3D[] = []
  const inverse = new Matrix4()
  const instanceMatrix = new Matrix4()
  const normalMatrix = new Matrix3()
  const localPoint = new Vector3()
  const localRay = new Vector3()
  return (
    scene: Object3D,
    camera: Camera,
    pointer: Vector2,
    faceNormal?: Vector3
  ): BlockData | null => {
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    targets.length = 0
    const addMesh = (object: Object3D): void => {
      const mesh = object as Mesh
      if (!mesh.isMesh) return
      const visible = Array.isArray(mesh.material)
        ? mesh.material.some((material) => material.visible)
        : mesh.material.visible
      if (visible) targets.push(mesh)
    }
    scene.traverseVisible((object) => {
      if (object.userData.viewportKind === 'blocks' && object.userData.blockPickable !== false)
        addMesh(object)
      else if (object.userData.viewportKind === 'turtle') object.traverseVisible(addMesh)
    })
    raycaster.layers.mask = camera.layers.mask
    setCameraRay(raycaster, pointer, camera, maxDistance)
    const hit = raycaster.intersectObjects(targets, false)[0]
    if (!hit || hit.object.userData.viewportKind !== 'blocks') return null
    let block: BlockData | undefined
    let matrix = hit.object.matrixWorld
    if (hit.object.userData.terrainChunk && hit.face) {
      localPoint.copy(hit.point).applyMatrix4(inverse.copy(matrix).invert())
      block = hit.object.userData.blockLookup?.get(terrainHitCell(localPoint, hit.face.normal))
    } else if (hit.instanceId !== undefined) {
      const mesh = hit.object as InstancedMesh
      const blocks = mesh.userData.blocks as BlockData[] | undefined
      block = blocks?.[hit.instanceId]
      if (block && faceNormal && hit.face) {
        mesh.getMatrixAt(hit.instanceId, instanceMatrix)
        matrix = instanceMatrix.premultiply(matrix)
      }
    }
    if (block && faceNormal && hit.face) {
      faceNormal.copy(hit.face.normal)
      if (hit.object.userData.terrainChunk && crossPlant(block.name)) {
        // Placement still targets a neighboring voxel, even when the model's
        // rendered face is diagonal. Use the cell side the camera faces.
        localRay.copy(raycaster.ray.direction).transformDirection(inverse)
        const [x, y, z] = [Math.abs(localRay.x), Math.abs(localRay.y), Math.abs(localRay.z)]
        const axis = y >= x && y >= z ? 'y' : x >= z ? 'x' : 'z'
        faceNormal.set(0, 0, 0)
        faceNormal[axis] = -Math.sign(localRay[axis])
      }
      faceNormal.applyNormalMatrix(normalMatrix.getNormalMatrix(matrix))
    }
    return block ?? null
  }
}
