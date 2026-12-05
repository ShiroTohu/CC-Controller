import { captureCameraPose } from './cameraNavigation'
import type { CameraNavigationRequest, CameraPose, NavigationCamera } from './cameraNavigation'
import type { OrbitControls } from 'three-stdlib'

/** Capture only middle-button gestures; left-click selection and touch remain untouched. */
export function blenderMouseNavigation(
  canvas: HTMLCanvasElement,
  rig: () => { camera: NavigationCamera; controls: OrbitControls | null },
  navigate: (request: CameraNavigationRequest) => void
): () => void {
  let drag: {
    id: number
    x: number
    y: number
    mode: 'orbit' | 'pan' | 'zoom' | 'dolly'
    pose: CameraPose
  } | null = null
  const finish = (cancel = false): void => {
    const previous = drag
    drag = null
    if (!previous) return
    if (cancel) navigate({ type: 'restore', pose: previous.pose })
    if (canvas.hasPointerCapture(previous.id)) canvas.releasePointerCapture(previous.id)
  }
  const down = (event: PointerEvent): void => {
    if (drag && event.button === 2) {
      event.preventDefault()
      event.stopImmediatePropagation()
      finish(true)
      return
    }
    if (event.button !== 1 || event.altKey || event.metaKey) return
    const { camera, controls } = rig()
    if (!controls) return
    event.preventDefault()
    event.stopImmediatePropagation()
    navigate({ type: 'begin' })
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      mode: event.ctrlKey ? (event.shiftKey ? 'dolly' : 'zoom') : event.shiftKey ? 'pan' : 'orbit',
      pose: captureCameraPose(camera, controls)
    }
    canvas.setPointerCapture(event.pointerId)
  }
  const move = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.id) return
    event.preventDefault()
    event.stopImmediatePropagation()
    // Additional mouse buttons can arrive as pointermove, not pointerdown.
    if (event.buttons & 2) {
      finish(true)
      return
    }
    const dx = event.clientX - drag.x,
      dy = event.clientY - drag.y
    drag.x = event.clientX
    drag.y = event.clientY
    if (drag.mode === 'orbit' && (dx || dy))
      navigate({
        type: 'orbit',
        fromDrag: true,
        yaw: (-dx * 2 * Math.PI) / Math.max(canvas.clientHeight, 1),
        pitch: (-dy * 2 * Math.PI) / Math.max(canvas.clientHeight, 1)
      })
    if (drag.mode === 'pan') navigate({ type: 'pan', dx, dy })
    if (drag.mode === 'zoom') navigate({ type: 'zoom', dy })
    if (drag.mode === 'dolly') navigate({ type: 'dolly', dy })
  }
  const up = (event: PointerEvent): void => {
    if (drag?.id !== event.pointerId || event.button !== 1) return
    event.preventDefault()
    event.stopImmediatePropagation()
    finish()
  }
  const cancel = (): void => finish(true)
  const end = (): void => finish()
  const key = (event: KeyboardEvent): void => {
    if (drag && event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      finish(true)
    }
  }
  const wheel = (event: WheelEvent): void => {
    if (!event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1
    navigate({ type: 'begin' })
    navigate({ type: 'pan', dx: -event.deltaX * units, dy: -event.deltaY * units })
  }
  canvas.addEventListener('pointerdown', down, true)
  canvas.addEventListener('pointermove', move, true)
  canvas.addEventListener('pointerup', up, true)
  canvas.addEventListener('pointercancel', cancel, true)
  canvas.addEventListener('lostpointercapture', end, true)
  canvas.addEventListener('wheel', wheel, { capture: true, passive: false })
  window.addEventListener('keydown', key, true)
  window.addEventListener('blur', end)
  return () => {
    finish()
    canvas.removeEventListener('pointerdown', down, true)
    canvas.removeEventListener('pointermove', move, true)
    canvas.removeEventListener('pointerup', up, true)
    canvas.removeEventListener('pointercancel', cancel, true)
    canvas.removeEventListener('lostpointercapture', end, true)
    canvas.removeEventListener('wheel', wheel, true)
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('blur', end)
  }
}
