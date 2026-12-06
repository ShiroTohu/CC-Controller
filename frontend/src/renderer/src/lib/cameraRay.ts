import { WebGPUCoordinateSystem } from 'three'
import type { Camera, OrthographicCamera, PerspectiveCamera, Raycaster, Vector2 } from 'three'

/** Include the entire orthographic depth range, including the space behind its eye. */
export function setCameraRay(
  raycaster: Raycaster,
  pointer: Vector2,
  camera: Camera,
  maxDistance = Infinity
): void {
  raycaster.setFromCamera(pointer, camera)
  raycaster.near = 0
  // Projection clipping still decides whether a point is visible at oblique
  // angles; a perspective far plane is not a sphere around the eye.
  raycaster.far = maxDistance
  const orthographic = camera as OrthographicCamera
  if (orthographic.isOrthographicCamera) {
    // Three r181's orthographic ray origin uses WebGL clip coordinates.
    const nearDepth = camera.coordinateSystem === WebGPUCoordinateSystem ? 0 : -1
    raycaster.ray.origin.set(pointer.x, pointer.y, nearDepth).unproject(orthographic)
    raycaster.far = Math.min(maxDistance, orthographic.far) - orthographic.near
  } else if ((camera as PerspectiveCamera).isPerspectiveCamera) {
    const elements = camera.matrixWorld.elements
    const { x, y, z } = raycaster.ray.direction
    const forward = -(x * elements[8] + y * elements[9] + z * elements[10])
    if (forward > 0) {
      const perspective = camera as PerspectiveCamera
      raycaster.near = perspective.near / forward
      raycaster.far = Math.min(maxDistance, perspective.far / forward)
    }
  }
}
