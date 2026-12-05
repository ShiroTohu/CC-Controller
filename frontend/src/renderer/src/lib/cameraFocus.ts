import { OrthographicCamera, Vector3 } from 'three'
import type { Box3, Camera } from 'three'
import type { OrbitControls } from 'three-stdlib'
import { frameCameraPose } from './cameraNavigation.ts'
import type { NavigationCamera } from './cameraNavigation'

export const TURTLE_FOCUS_SECONDS = 0.8

/** Smoothly pan and zoom without changing the viewing side or tracking later telemetry. */
export function createTurtleFocus(
  camera: Camera,
  controls: OrbitControls,
  point: { x: number; y: number; z: number },
  distance = 8
) {
  const target = new Vector3(point.x, point.y, point.z)
  const offset = camera.position.clone().sub(controls.target)
  const startRadius = offset.length()
  const direction = startRadius > 1e-6 ? offset.normalize() : new Vector3(1, 1, 1).normalize()
  const endRadius = Math.max(
    controls.minDistance ?? 0,
    Math.min(distance, startRadius || distance, controls.maxDistance ?? Infinity)
  )
  const endZoom =
    camera instanceof OrthographicCamera
      ? Math.min(
          controls.maxZoom ?? Infinity,
          Math.max(
            controls.minZoom ?? 0,
            (camera.zoom * (startRadius || endRadius)) / Math.max(endRadius, 0.05)
          )
        )
      : 1
  return animateFocus(
    camera,
    controls,
    target,
    target.clone().addScaledVector(direction, endRadius),
    endZoom
  )
}

/** Animate to the same fitted bounds as the regular frame command. */
export function createBoundsFocus(camera: NavigationCamera, controls: OrbitControls, bounds: Box3) {
  const pose = frameCameraPose(camera, controls, bounds)
  return pose && animateFocus(camera, controls, pose.target, pose.position, pose.zoom)
}

function animateFocus(
  camera: Camera,
  controls: OrbitControls,
  target: Vector3,
  position: Vector3,
  endZoom: number
): (progress: number) => void {
  const start = camera.position.clone()
  const startTarget = controls.target.clone()
  const startZoom = camera instanceof OrthographicCamera ? camera.zoom : 1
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
    if (t === 1) {
      controls.target.copy(target)
      camera.position.copy(position)
    } else {
      controls.target.lerpVectors(startTarget, target, ease)
      camera.position.lerpVectors(start, position, ease)
    }
    camera.lookAt(controls.target)
    if (camera instanceof OrthographicCamera) {
      camera.zoom = t === 1 ? endZoom : startZoom + (endZoom - startZoom) * ease
      camera.updateProjectionMatrix()
    }
    controls.update()
  }
}
