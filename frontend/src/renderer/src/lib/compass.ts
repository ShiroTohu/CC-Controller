import { Quaternion, Spherical, Vector3 } from 'three'
import type { Camera } from 'three'
import type { OrbitControls } from 'three-stdlib'

// Shared by the gizmo and the grid's origin axes.
export const AXIS_COLORS = { x: '#ff0000', y: '#00ff00', z: '#0000ff' } as const

export const compassDirections = [
  { label: 'N', axis: '−Z', vector: [0, 0, -1], color: AXIS_COLORS.z },
  { label: 'E', axis: '+X', vector: [1, 0, 0], color: AXIS_COLORS.x },
  { label: 'S', axis: '+Z', vector: [0, 0, 1], color: AXIS_COLORS.z },
  { label: 'W', axis: '−X', vector: [-1, 0, 0], color: AXIS_COLORS.x },
  { label: 'Up', axis: '+Y', vector: [0, 1, 0], color: AXIS_COLORS.y },
  { label: 'Down', axis: '−Y', vector: [0, -1, 0], color: AXIS_COLORS.y }
] as const

export type CompassDirection = (typeof compassDirections)[number]

/** Blender's front/right/top bindings, adapted to Minecraft's Y-up coordinates. */
export function numpadView(
  event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>
): CompassDirection | undefined {
  if (event.altKey || event.metaKey || event.shiftKey) return undefined
  const axes: Record<string, string> = { Numpad1: 'Z', Numpad3: 'X', Numpad7: 'Y' }
  const axis = axes[event.code]
  if (!axis) return undefined
  return compassDirections.find(
    (direction) => direction.axis === `${event.ctrlKey ? '−' : '+'}${axis}`
  )
}

/** Build an orbit transition, preserving the target and distance throughout. */
export function createCompassTransition(
  camera: Camera,
  controls: OrbitControls,
  direction: CompassDirection,
  toggleOpposite = true
) {
  const target = controls.target.clone()
  const initialOffset = camera.position.clone().sub(target)
  const radius = initialOffset.length()
  const start = new Spherical().setFromVector3(initialOffset)
  const damping = controls.enableDamping
  // Consume any remaining drag inertia before positioning the camera.
  controls.enableDamping = false
  controls.update()
  controls.target.copy(target)
  const offset = new Vector3(...direction.vector)
  // The opposite orb is hidden directly behind the current one in an axis view.
  // Selecting the current side again exposes its opposite instead of doing nothing.
  const current = initialOffset.normalize()
  if (toggleOpposite && current.dot(offset) > 0.999999) offset.negate()
  // OrbitControls cannot sit exactly on a pole. Keep a tiny, stable Z offset
  // so top/bottom views remain upright and can be orbited again afterwards.
  if (Math.abs(offset.y) === 1) offset.z = 1e-6
  const end = new Spherical().setFromVector3(offset)
  const turn = Math.atan2(Math.sin(end.theta - start.theta), Math.cos(end.theta - start.theta))
  controls.enableDamping = damping
  return (progress: number) => {
    const t = Math.max(0, Math.min(1, progress))
    const ease = t * t * (3 - 2 * t)
    const orbit = new Spherical(
      radius,
      start.phi + (end.phi - start.phi) * ease,
      start.theta + turn * ease
    )
    orbit.makeSafe()
    controls.target.copy(target)
    camera.position.copy(target).add(new Vector3().setFromSpherical(orbit))
    camera.up.set(0, 1, 0)
    camera.lookAt(target)
    controls.update()
  }
}

/** Rotate world-space directions into the camera's local frame, without translation. */
export function projectCompass(cameraQuaternion: Quaternion) {
  const inverse = cameraQuaternion.clone().invert()
  return compassDirections.map((direction) => {
    const point = new Vector3(...direction.vector).applyQuaternion(inverse)
    return { ...direction, x: point.x * 48, y: -point.y * 48, depth: point.z }
  })
}
