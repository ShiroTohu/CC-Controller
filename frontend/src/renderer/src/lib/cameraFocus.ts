import { OrthographicCamera, Vector3 } from 'three'
import type { Camera } from 'three'
import type { OrbitControls } from 'three-stdlib'

export const TURTLE_FOCUS_SECONDS = 0.8

/** Smoothly pan and zoom without changing the viewing side or tracking later telemetry. */
export function createTurtleFocus(
  camera: Camera,
  controls: OrbitControls,
  point: { x: number; y: number; z: number },
  distance = 8
) {
  const start = camera.position.clone()
  const startTarget = controls.target.clone()
  const target = new Vector3(point.x, point.y, point.z)
  const offset = start.clone().sub(startTarget)
  const startRadius = offset.length()
  const direction = startRadius > 1e-6 ? offset.normalize() : new Vector3(1, 1, 1).normalize()
  const endRadius = Math.max(
    controls.minDistance ?? 0,
    Math.min(distance, startRadius || distance, controls.maxDistance ?? Infinity)
  )
  const startZoom = camera instanceof OrthographicCamera ? camera.zoom : 1
  const endZoom =
    camera instanceof OrthographicCamera
      ? Math.min(
          controls.maxZoom ?? Infinity,
          Math.max(
            controls.minZoom ?? 0,
            (startZoom * (startRadius || endRadius)) / Math.max(endRadius, 0.05)
          )
        )
      : startZoom
  // Drain old drag inertia, then restore the visible pose before any frame is drawn.
  const damping = controls.enableDamping
  controls.enableDamping = false
  controls.update()
  controls.target.copy(startTarget)
  camera.position.copy(start)
  camera.lookAt(startTarget)
  controls.update()
  controls.enableDamping = damping
  return (progress: number) => {
    const t = Math.max(0, Math.min(1, progress))
    const ease = t * t * (3 - 2 * t)
    if (t === 1) controls.target.copy(target)
    else controls.target.lerpVectors(startTarget, target, ease)
    camera.position
      .copy(controls.target)
      .addScaledVector(direction, startRadius + (endRadius - startRadius) * ease)
    camera.lookAt(controls.target)
    if (camera instanceof OrthographicCamera) {
      camera.zoom = startZoom + (endZoom - startZoom) * ease
      camera.updateProjectionMatrix()
    }
    controls.update()
  }
}
