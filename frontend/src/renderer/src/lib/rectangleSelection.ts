import { Vector3, WebGPUCoordinateSystem } from 'three'
import type { Camera } from 'three'
import type { ComputerData } from './worldState'

export type ScreenPoint = { x: number; y: number }
export type ViewportBounds = { left: number; top: number; width: number; height: number }
export type ScreenRectangle = { left: number; top: number; right: number; bottom: number }

export function selectionRectangle(
  from: ScreenPoint,
  to: ScreenPoint,
  bounds: ViewportBounds
): ScreenRectangle {
  const x = (value: number): number =>
    Math.max(bounds.left, Math.min(bounds.left + bounds.width, value))
  const y = (value: number): number =>
    Math.max(bounds.top, Math.min(bounds.top + bounds.height, value))
  return {
    left: x(Math.min(from.x, to.x)),
    right: x(Math.max(from.x, to.x)),
    top: y(Math.min(from.y, to.y)),
    bottom: y(Math.max(from.y, to.y))
  }
}

/** Select rendered turtle centres inside the rectangle and camera frustum, not explorer-only computers. */
export function rectangleDeviceIds(
  computers: ComputerData[],
  camera: Camera,
  bounds: ViewportBounds,
  rectangle: ScreenRectangle
): number[] {
  if (bounds.width <= 0 || bounds.height <= 0) return []
  camera.updateMatrixWorld()
  const point = new Vector3()
  const nearDepth = camera.coordinateSystem === WebGPUCoordinateSystem ? 0 : -1
  return computers
    .filter((computer) => {
      if (
        computer.type !== 'turtle' ||
        ![computer.x, computer.y, computer.z].every(Number.isFinite)
      )
        return false
      point.set(computer.x, computer.y, computer.z).project(camera)
      if (
        ![point.x, point.y, point.z].every(Number.isFinite) ||
        Math.abs(point.x) > 1 ||
        Math.abs(point.y) > 1 ||
        point.z < nearDepth ||
        point.z > 1
      )
        return false
      const x = bounds.left + ((point.x + 1) * bounds.width) / 2
      const y = bounds.top + ((1 - point.y) * bounds.height) / 2
      return (
        x >= rectangle.left && x <= rectangle.right && y >= rectangle.top && y <= rectangle.bottom
      )
    })
    .map((computer) => computer.id)
}

export function mergeRectangleSelection(
  current: number[],
  hits: number[],
  additive: boolean
): number[] {
  return [...new Set(additive ? [...current, ...hits] : hits)]
}
