import type { MinePoint } from './mineSelection'

export type BuildBlock = MinePoint & { block_type: string }
export const buildKey = ({ x, y, z }: MinePoint): string => `${x},${y},${z}`
export const validBuildPoint = (point: MinePoint): boolean =>
  Number.isInteger(point.x) && Number.isInteger(point.y) && Number.isInteger(point.z) &&
  Math.abs(point.x) <= 30000000 && Math.abs(point.z) <= 30000000 &&
  point.y >= -64 && point.y <= 319

/** Use the dominant world-space face axis, never a rounded ray position. */
export function buildAdjacent(point: MinePoint, normal: MinePoint): MinePoint | null {
  const axes = ['x', 'y', 'z'] as const
  const axis = axes.reduce((a, b) => Math.abs(normal[a]) >= Math.abs(normal[b]) ? a : b)
  if (!Number.isFinite(normal[axis]) || Math.abs(normal[axis]) < 0.5) return null
  const next = { x: point.x, y: point.y, z: point.z }
  next[axis] += Math.sign(normal[axis])
  return validBuildPoint(next) ? next : null
}

export function editBuild(
  blocks: readonly BuildBlock[], point: MinePoint, blockType?: string
): BuildBlock[] {
  if (!validBuildPoint(point)) return [...blocks]
  const remaining = blocks.filter((block) => buildKey(block) !== buildKey(point))
  if (blockType && remaining.length < 256)
    remaining.push({ x: point.x, y: point.y, z: point.z, block_type: blockType })
  return remaining
}
