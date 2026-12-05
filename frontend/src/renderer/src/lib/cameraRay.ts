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
    // Three starts orthographic rays at camera-local z=0, not the near plane.
    raycaster.ray.origin.addScaledVector(raycaster.ray.direction, orthographic.near)
    raycaster.far = Math.min(maxDistance, orthographic.far) - orthographic.near
  }
}
