import { useLayoutEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { OrthographicCamera, Vector3 } from 'three'
import type { OrbitControls } from 'three-stdlib'
import type { ComputerData } from '../lib/worldState'
import { captureCameraPose, restoreCameraPose } from '../lib/cameraNavigation'
import type { NavigationCamera } from '../lib/cameraNavigation'
import { MANUAL_CAMERA_OFFSET } from '../lib/manualView'
import { VIEW_DISTANCE } from './WorldGrid'
import { smoothTurtleAxis } from '../lib/turtleMotion'

export function ManualCamera({
  computer,
  active,
  onProjectionChange,
  tickSpeed = 20,
  renderedPositions
}: {
  computer?: ComputerData
  active: boolean
  onProjectionChange: (orthographic: boolean) => void
  tickSpeed?: number
  renderedPositions?: Map<number, Vector3>
}): null {
  const get = useThree((state) => state.get),
    set = useThree((state) => state.set)
  const camera = useRef<OrthographicCamera | null>(null)
  const latest = useRef(computer)
  latest.current = computer
  useLayoutEffect(() => {
    const rig = get(),
      controls = rig.controls as OrbitControls | null,
      target = latest.current
    if (!active || !target || !controls) return
    const saved = captureCameraPose(rig.camera as NavigationCamera, controls)
    const aspect = rig.size.width / Math.max(rig.size.height, 1)
    const next = new OrthographicCamera(
      -12 * aspect,
      12 * aspect,
      12,
      -12,
      -VIEW_DISTANCE * 2,
      VIEW_DISTANCE * 2
    )
    Object.assign(next, { manual: true })
    const anchor = renderedPositions?.get(target.id) || target
    followAnchor.current.set(anchor.x, anchor.y, anchor.z)
    velocity.current.set(0, 0, 0)
    controls.target.set(anchor.x, anchor.y, anchor.z)
    next.position.set(
      anchor.x + MANUAL_CAMERA_OFFSET.x,
      anchor.y + MANUAL_CAMERA_OFFSET.y,
      anchor.z + MANUAL_CAMERA_OFFSET.z
    )
    next.lookAt(controls.target)
    next.updateMatrixWorld()
    controls.object = next
    camera.current = next
    set({ camera: next })
    onProjectionChange(true)
    return () => {
      camera.current = null
      restoreCameraPose(saved, controls)
      set({ camera: saved.camera })
      onProjectionChange(saved.camera instanceof OrthographicCamera)
    }
  }, [active, get, set, onProjectionChange, renderedPositions])
  const destination = useRef(new Vector3())
  const velocity = useRef(new Vector3())
  const followAnchor = useRef(new Vector3())
  const previousAnchor = useRef(new Vector3())
  useFrame((state, delta) => {
    const current = state.camera,
      target = latest.current,
      controls = state.controls as OrbitControls | null
    if (!camera.current || !target || !controls) return
    previousAnchor.current.copy(followAnchor.current)
    const rendered = renderedPositions?.get(target.id)
    if (rendered) followAnchor.current.copy(rendered)
    else {
      destination.current.set(target.x, target.y, target.z)
      for (const axis of ['x', 'y', 'z'] as const) {
        const [value, speed] = smoothTurtleAxis(
          followAnchor.current[axis],
          velocity.current[axis],
          destination.current[axis],
          delta,
          tickSpeed
        )
        followAnchor.current[axis] = value
        velocity.current[axis] = speed
      }
    }
    // Translate the user's camera rig with the turtle; preserve orbit, pan and zoom.
    previousAnchor.current.subVectors(followAnchor.current, previousAnchor.current)
    controls.target.add(previousAnchor.current)
    current.position.add(previousAnchor.current)
    controls.update()
    current.updateMatrixWorld()
  })
  return null
}
