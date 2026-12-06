import { WebGPUCoordinateSystem } from 'three'
import type { Camera, OrthographicCamera, Raycaster, Vector2 } from 'three'

/** Include the entire orthographic depth range, including the space behind its eye. */
export function setCameraRay(
  raycaster: Raycaster,
  pointer: Vector2,
  camera: Camera,
  maxDistance = Infinity
): void {
  raycaster.setFromCamera(pointer, camera)
  raycaster.near = 0
  raycaster.far = maxDistance
  const orthographic = camera as OrthographicCamera
  if (orthographic.isOrthographicCamera) {
    // Three r181's orthographic ray origin uses WebGL clip coordinates.
    const nearDepth = camera.coordinateSystem === WebGPUCoordinateSystem ? 0 : -1
    raycaster.ray.origin.set(pointer.x, pointer.y, nearDepth).unproject(orthographic)
    raycaster.far = Math.min(maxDistance, orthographic.far) - orthographic.near
  }
}
