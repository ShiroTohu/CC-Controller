import type { BlockData } from '../components/BlockData'
import { blockIndex, indexedBlock } from './blockStore.ts'

export const MANUAL_CAMERA_OFFSET = { x: 12, y: 16, z: 12 }
export const blockCellKey = (point: { x: number; y: number; z: number }): string =>
  `${point.x},${point.y},${point.z}`

/** Sample the short camera-to-body sight bundle using the existing spatial index. */
export function manualOcclusionCells(
  blocks: BlockData[],
  target: { x: number; y: number; z: number }
): Set<string> {
  const result = new Set<string>()
  const index = blockIndex(blocks)
  const eye = {
    x: target.x + MANUAL_CAMERA_OFFSET.x,
    y: target.y + MANUAL_CAMERA_OFFSET.y,
    z: target.z + MANUAL_CAMERA_OFFSET.z
  }
  for (const dx of [-0.45, 0, 0.45])
    for (const dy of [-0.45, 0.45])
      for (const dz of [-0.45, 0.45]) {
        const end = { x: target.x + dx, y: target.y + dy, z: target.z + dz }
        const steps = Math.ceil(Math.hypot(eye.x - end.x, eye.y - end.y, eye.z - end.z) * 4)
        for (let step = 0; step < steps - 2; step++) {
          const t = step / steps
          const x = Math.round(eye.x + (end.x - eye.x) * t),
            y = Math.round(eye.y + (end.y - eye.y) * t),
            z = Math.round(eye.z + (end.z - eye.z) * t)
          if (indexedBlock(index, { x, y, z })) result.add(`${x},${y},${z}`)
        }
      }
  return result
}
