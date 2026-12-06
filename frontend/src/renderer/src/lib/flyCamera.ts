import { Euler, MathUtils, Vector3 } from 'three'
import type { NavigationCamera } from './cameraNavigation'

const flyKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight'])
const inputTarget =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'
const blockingOverlay = '[role="dialog"], [role="alertdialog"], [role="menu"]'

export function lookFromCamera(
  camera: NavigationCamera,
  target: Vector3,
  dx: number,
  dy: number
): void {
  const angles = new Euler().setFromQuaternion(camera.quaternion, 'YXZ')
  angles.y -= dx * 0.003
  angles.x = MathUtils.clamp(angles.x - dy * 0.003, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01)
  angles.z = 0
  camera.up.set(0, 1, 0)
  camera.quaternion.setFromEuler(angles)
  target.copy(camera.position).addScaledVector(camera.getWorldDirection(new Vector3()), 8)
  camera.updateMatrixWorld()
}

export function moveFlyCamera(
  camera: NavigationCamera,
  target: Vector3,
  keys: ReadonlySet<string>,
  dt: number
): boolean {
  const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA'))
  const ahead = Number(keys.has('KeyW')) - Number(keys.has('KeyS'))
  const vertical =
    Number(keys.has('Space')) - Number(keys.has('ShiftLeft') || keys.has('ShiftRight'))
  if (!right && !ahead && !vertical) return false
  const distance = (Math.min(dt, 0.05) * 18) / Math.hypot(right, ahead, vertical)
  const movement = new Vector3(right, 0, -ahead).applyQuaternion(camera.quaternion)
  movement.y += vertical
  movement.multiplyScalar(distance)
  camera.position.add(movement)
  target.add(movement)
  camera.updateMatrixWorld()
  return true
}

/** Pointer lock is optional: dragging still looks around when the host disallows it. */
export function bindFlyCamera(
  canvas: HTMLCanvasElement,
  look: (dx: number, dy: number) => void,
  exit: () => void
): { keys: Set<string>; dispose: () => void } {
  const keys = new Set<string>()
  let drag: { id: number; x: number; y: number } | undefined
  let wasLocked = false
  let disposed = false

  const clear = (): void => keys.clear()
  const editable = (): boolean =>
    !!document.activeElement?.closest(inputTarget) || !!document.querySelector(blockingOverlay)
  const down = (event: KeyboardEvent): void => {
    if (event.isComposing || editable()) return
    if (event.code === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      exit()
      return
    }
    if (!flyKeys.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return
    keys.add(event.code)
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const up = (event: KeyboardEvent): void => {
    keys.delete(event.code)
  }
  const start = (event: PointerEvent): void => {
    if (event.button !== 0 || document.pointerLockElement === canvas) return
    event.preventDefault()
    event.stopImmediatePropagation()
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY }
    try {
      void Promise.resolve(canvas.requestPointerLock?.())
        .then(() => {
          if (disposed && document.pointerLockElement === canvas) document.exitPointerLock()
        })
        .catch(() => {})
    } catch {
      // Dragging remains available when pointer lock cannot start.
    }
  }
  const move = (event: PointerEvent): void => {
    if (document.pointerLockElement === canvas) {
      look(event.movementX, event.movementY)
    } else if (drag?.id === event.pointerId && event.buttons & 1) {
      look(event.clientX - drag.x, event.clientY - drag.y)
      drag.x = event.clientX
      drag.y = event.clientY
    }
  }
  const stop = (): void => {
    drag = undefined
  }
  const lockChanged = (): void => {
    const locked = document.pointerLockElement === canvas
    if (locked) stop()
    else if (wasLocked) exit()
    wasLocked = locked
  }
  const focus = (): void => {
    if (editable()) clear()
  }
  window.addEventListener('keydown', down, true)
  window.addEventListener('keyup', up, true)
  window.addEventListener('blur', clear)
  document.addEventListener('focusin', focus)
  canvas.addEventListener('pointerdown', start, true)
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
  window.addEventListener('pointercancel', stop)
  document.addEventListener('pointerlockchange', lockChanged)
  return {
    keys,
    dispose() {
      disposed = true
      clear()
      document.removeEventListener('pointerlockchange', lockChanged)
      if (document.pointerLockElement === canvas) document.exitPointerLock()
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', clear)
      document.removeEventListener('focusin', focus)
      canvas.removeEventListener('pointerdown', start, true)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
    }
  }
}
