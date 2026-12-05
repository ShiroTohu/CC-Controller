import { Box3, MathUtils, OrthographicCamera, Spherical, Vector3 } from 'three'
import type { PerspectiveCamera } from 'three'
import type { OrbitControls } from 'three-stdlib'
import type { CompassDirection } from './compass'

export type NavigationCamera = PerspectiveCamera | OrthographicCamera
export type CameraNavigationRequest =
  | { type: 'begin' }
  | { type: 'zoom'; dy: number }
  | { type: 'pan'; dx: number; dy: number }
  | { type: 'projection' }
  | { type: 'axis'; direction: CompassDirection; toggleOpposite?: boolean }
  | { type: 'look'; direction: [number, number, number] }
  | { type: 'orbit'; yaw: number; pitch: number; fromDrag?: boolean }
  | { type: 'dolly'; dy: number }
  | { type: 'frame'; selected: boolean }
  | { type: 'frameBounds'; bounds: Box3 }
  | { type: 'restore'; pose: CameraPose }

export interface CameraPose {
  camera: NavigationCamera
  position: Vector3
  target: Vector3
  up: Vector3
  zoom: number
}

export function captureCameraPose(camera: NavigationCamera, controls: OrbitControls): CameraPose {
  return {
    camera,
    position: camera.position.clone(),
    target: controls.target.clone(),
    up: camera.up.clone(),
    zoom: camera.zoom
  }
}

export function restoreCameraPose(pose: CameraPose, controls: OrbitControls): void {
  controls.object = pose.camera
  pose.camera.position.copy(pose.position)
  pose.camera.up.copy(pose.up)
  pose.camera.zoom = pose.zoom
  controls.target.copy(pose.target)
  pose.camera.updateProjectionMatrix()
  controls.update()
}

export function numpadNavigation(
  event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>
): CameraNavigationRequest | undefined {
  if (event.altKey || event.metaKey || event.shiftKey) return undefined
  const steps: Record<string, [number, number]> = {
    Numpad4: [-1, 0],
    Numpad6: [1, 0],
    Numpad8: [0, -1],
    Numpad2: [0, 1]
  }
  const step = steps[event.code]
  if (step)
    return event.ctrlKey
      ? { type: 'pan', dx: -step[0] * 40, dy: -step[1] * 40 }
      : { type: 'orbit', yaw: (step[0] * Math.PI) / 12, pitch: (step[1] * Math.PI) / 12 }
  if (event.ctrlKey) return undefined
  if (event.code === 'Numpad9') return { type: 'orbit', yaw: Math.PI, pitch: 0 }
  if (event.code === 'Numpad5') return { type: 'projection' }
  if (event.code === 'NumpadAdd' || event.code === 'NumpadSubtract')
    return { type: 'zoom', dy: event.code === 'NumpadAdd' ? -20 : 20 }
  if (event.code === 'Home' || event.code === 'NumpadDecimal')
    return { type: 'frame', selected: event.code === 'NumpadDecimal' }
  return undefined
}

export function orbitCamera(
  camera: NavigationCamera,
  controls: OrbitControls,
  yaw: number,
  pitch: number
): void {
  const orbit = new Spherical().setFromVector3(camera.position.clone().sub(controls.target))
  orbit.theta = MathUtils.clamp(
    orbit.theta + yaw,
    controls.minAzimuthAngle ?? -Infinity,
    controls.maxAzimuthAngle ?? Infinity
  )
  orbit.phi = MathUtils.clamp(
    orbit.phi + pitch,
    controls.minPolarAngle ?? 0,
    controls.maxPolarAngle ?? Math.PI
  )
  orbit.makeSafe()
  camera.position.copy(controls.target).add(new Vector3().setFromSpherical(orbit))
  controls.update()
}

export function dollyCamera(camera: NavigationCamera, controls: OrbitControls, dy: number): void {
  const movement = controls.target
    .clone()
    .sub(camera.position)
    .normalize()
    .multiplyScalar(-dy * cameraViewHeight(camera, controls.target) * 0.005)
  camera.position.add(movement)
  controls.target.add(movement)
  controls.update()
}

export function frameCameraPose(
  camera: NavigationCamera,
  controls: OrbitControls,
  bounds: Box3
): CameraPose | undefined {
  if (bounds.isEmpty()) return undefined
  const center = bounds.getCenter(new Vector3())
  const radius = Math.max(bounds.getSize(new Vector3()).length() / 2, 0.5) * 1.1
  const side = camera.position.clone().sub(controls.target).normalize()
  if (side.lengthSq() === 0) side.set(1, 1, 1).normalize()
  let distance = camera.position.distanceTo(controls.target)
  let zoom = camera.zoom
  if (camera instanceof OrthographicCamera) {
    // Zoom alone cannot bring content behind an orthographic camera into view.
    distance = Math.min(controls.maxDistance, Math.max(distance, radius + camera.near * 2))
    zoom = MathUtils.clamp(
      Math.min(camera.right - camera.left, camera.top - camera.bottom) / (2 * radius),
      Math.max(controls.minZoom, 1e-6),
      controls.maxZoom
    )
  } else {
    const vertical = MathUtils.degToRad(camera.getEffectiveFOV()) / 2
    const horizontal = Math.atan(Math.tan(vertical) * camera.aspect)
    distance = MathUtils.clamp(
      radius / Math.sin(Math.min(vertical, horizontal)),
      Math.max(controls.minDistance, 0.05),
      controls.maxDistance
    )
  }
  return {
    camera,
    target: center,
    position: center.clone().addScaledVector(side, distance),
    up: camera.up.clone(),
    zoom
  }
}

export function frameCamera(camera: NavigationCamera, controls: OrbitControls, bounds: Box3): void {
  const pose = frameCameraPose(camera, controls, bounds)
  if (!pose) return
  controls.target.copy(pose.target)
  camera.position.copy(pose.position)
  if (camera instanceof OrthographicCamera) {
    camera.zoom = pose.zoom
    camera.updateProjectionMatrix()
  }
  controls.update()
}

/** Drain damping without allowing the old gesture to alter the visible pose. */
export function stopCameraInertia(camera: NavigationCamera, controls: OrbitControls): void {
  const position = camera.position.clone()
  const target = controls.target.clone()
  const zoom = camera.zoom
  const damping = controls.enableDamping
  controls.enableDamping = false
  controls.update()
  camera.position.copy(position)
  controls.target.copy(target)
  camera.zoom = zoom
  camera.updateProjectionMatrix()
  controls.update()
  controls.enableDamping = damping
}

export function cameraViewHeight(camera: NavigationCamera, target: Vector3): number {
  return camera instanceof OrthographicCamera
    ? (camera.top - camera.bottom) / camera.zoom
    : 2 *
        camera.position.distanceTo(target) *
        Math.tan(MathUtils.degToRad(camera.getEffectiveFOV()) / 2)
}

/** Up zooms in, down zooms out, exponentially and independently of event rate. */
export function zoomCamera(camera: NavigationCamera, controls: OrbitControls, dy: number): void {
  if (!Number.isFinite(dy)) return
  const factor = Math.exp(MathUtils.clamp(dy * 0.01, -20, 20))
  if (camera instanceof OrthographicCamera) {
    camera.zoom = MathUtils.clamp(
      camera.zoom / factor,
      Math.max(controls.minZoom, 1e-6),
      controls.maxZoom
    )
    camera.updateProjectionMatrix()
  } else {
    const offset = camera.position.clone().sub(controls.target)
    const radius = MathUtils.clamp(
      offset.length() * factor,
      Math.max(controls.minDistance, 0.05),
      controls.maxDistance
    )
    camera.position.copy(controls.target).addScaledVector(offset.normalize(), radius)
  }
  controls.update()
}

/** Screen-space pan: the scene follows the pointer, without changing viewing side. */
export function panCamera(
  camera: NavigationCamera,
  controls: OrbitControls,
  dx: number,
  dy: number,
  viewportHeight: number
): void {
  if (![dx, dy, viewportHeight].every(Number.isFinite) || viewportHeight <= 0) return
  camera.updateMatrixWorld()
  const units = cameraViewHeight(camera, controls.target) / viewportHeight
  const movement = new Vector3()
    .setFromMatrixColumn(camera.matrixWorld, 0)
    .multiplyScalar(-dx * units)
    .addScaledVector(new Vector3().setFromMatrixColumn(camera.matrixWorld, 1), dy * units)
  camera.position.add(movement)
  controls.target.add(movement)
  controls.update()
}

/** Match the visible target plane when switching projection; keep orientation and target. */
export function toggleCameraProjection(
  camera: NavigationCamera,
  perspective: PerspectiveCamera,
  controls: OrbitControls,
  aspect: number
): NavigationCamera {
  const height = cameraViewHeight(camera, controls.target)
  let next: NavigationCamera
  if (camera instanceof OrthographicCamera) {
    const distance = height / (2 * Math.tan(MathUtils.degToRad(perspective.getEffectiveFOV()) / 2))
    perspective.aspect = aspect
    perspective.position
      .copy(controls.target)
      .addScaledVector(camera.position.clone().sub(controls.target).normalize(), distance)
    next = perspective
  } else {
    const half = height / 2
    next = Object.assign(
      // Orthographic orbit must not slice the grid at the eye plane. Unlike a
      // perspective frustum, parallel projection can show geometry behind the eye.
      new OrthographicCamera(-half * aspect, half * aspect, half, -half, -camera.far, camera.far),
      { manual: true }
    )
    next.position.copy(camera.position)
    const tangent = Math.tan(MathUtils.degToRad(camera.getEffectiveFOV()) / 2)
    controls.minZoom = Number.isFinite(controls.maxDistance)
      ? half / (tangent * controls.maxDistance)
      : 1e-6
    controls.maxZoom = half / (tangent * Math.max(controls.minDistance, 0.05))
  }
  next.quaternion.copy(camera.quaternion)
  next.up.copy(camera.up)
  next.layers.mask = camera.layers.mask
  next.updateProjectionMatrix()
  next.updateMatrixWorld()
  controls.object = next
  controls.update()
  return next
}
