import { blockIndex, indexedBlock } from './blockStore.ts'
import type { BlockData } from '../components/BlockData'

export const MINE_AXES = ['x', 'y', 'z'] as const
export const MINE_LIMITS = { cubes: 32, volume: 16_384, points: 256 }
export const MINE_BOUNDS = {
  x: { min: -30_000_000, max: 30_000_000 },
  y: { min: -64, max: 319 },
  z: { min: -30_000_000, max: 30_000_000 }
}

export interface MinePoint {
  x: number
  y: number
  z: number
}

export interface MineCuboid {
  lower: MinePoint
  upper: MinePoint
  block_types: string[] | null
}

export interface PaintedBlock extends MinePoint {
  block_type: string
}

export interface MineSelection {
  cuboids: MineCuboid[]
  painted: PaintedBlock[]
  keep: MinePoint[]
  include_unmapped: boolean
}

export type MineBrush = 'paint' | 'keep' | 'eyedropper'

export const emptyMineSelection: MineSelection = {
  cuboids: [],
  painted: [],
  keep: [],
  include_unmapped: true
}

export const minePointKey = ({ x, y, z }: MinePoint): string => `${x},${y},${z}`
export const formatMinePoint = ({ x, y, z }: MinePoint): string => `(${x}, ${y}, ${z})`

export function validMinePoint(point: MinePoint): boolean {
  return MINE_AXES.every(
    (axis) =>
      Number.isInteger(point[axis]) &&
      point[axis] >= MINE_BOUNDS[axis].min &&
      point[axis] <= MINE_BOUNDS[axis].max
  )
}

export function validBlockId(name: string): boolean {
  return name.length <= 100 && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(name)
}

export function newMineCuboid(anchor: MinePoint): MineCuboid {
  const lower = { x: 0, y: 0, z: 0 }
  const upper = { x: 0, y: 0, z: 0 }
  for (const axis of MINE_AXES) {
    const { min, max } = MINE_BOUNDS[axis]
    lower[axis] = Math.min(max - 2, Math.max(min, Math.round(anchor[axis]) - 1))
    upper[axis] = lower[axis] + 2
  }
  return { lower, upper, block_types: null }
}

export function cubeSize(cube: MineCuboid, axis: (typeof MINE_AXES)[number]): number {
  return cube.upper[axis] - cube.lower[axis] + 1
}

export function cubeBoundsError(cube: MineCuboid): string {
  if (
    !validMinePoint(cube.lower) ||
    !validMinePoint(cube.upper) ||
    MINE_AXES.some((axis) => cubeSize(cube, axis) < 1)
  )
    return 'Enter whole block coordinates and a positive size inside the world limits.'
  if (MINE_AXES.reduce((size, axis) => size * cubeSize(cube, axis), 1) > MINE_LIMITS.volume)
    return `A cube can cover at most ${MINE_LIMITS.volume.toLocaleString()} cells.`
  return ''
}

export function cubePolicyError(cube: MineCuboid): string {
  const types = cube.block_types
  if (types !== null && (!types.length || types.length > MINE_LIMITS.points))
    return `Select between 1 and ${MINE_LIMITS.points} block types, or choose All permitted blocks.`
  if (types?.some((name) => !validBlockId(name))) return 'Use valid namespaced block IDs.'
  return ''
}

export function applyMineBrush(
  selection: MineSelection,
  brush: 'paint' | 'keep',
  block: BlockData
): { selection: MineSelection; error: string } {
  if (!validMinePoint(block) || (brush === 'paint' && !validBlockId(block.name)))
    return { selection, error: 'This block cannot be included in a mining draft.' }
  const key = minePointKey(block)
  const { x, y, z } = block
  const points = selection[brush === 'paint' ? 'painted' : 'keep']
  const remaining = points.filter((point) => minePointKey(point) !== key)
  const removing = remaining.length !== points.length
  if (!removing && points.length >= MINE_LIMITS.points)
    return {
      selection,
      error: `At most ${MINE_LIMITS.points} ${brush === 'paint' ? 'painted' : 'kept'} cells are allowed.`
    }
  return {
    selection:
      brush === 'paint'
        ? {
            ...selection,
            painted: removing
              ? selection.painted.filter((point) => minePointKey(point) !== key)
              : [...selection.painted, { x, y, z, block_type: block.name }]
          }
        : { ...selection, keep: removing ? remaining : [...selection.keep, { x, y, z }] },
    error: ''
  }
}

/** Estimate draft coverage using only the loaded map. The server owns the actual terrain snapshot. */
export function assessMineSelection(
  selection: MineSelection,
  blocks: BlockData[]
): { error: string; volume: number; mapped: number; unmapped: number } {
  const { cuboids, painted, keep } = selection
  const invalid = { volume: 0, mapped: 0, unmapped: 0 }
  if (cuboids.length > MINE_LIMITS.cubes)
    return { ...invalid, error: `Use at most ${MINE_LIMITS.cubes} cubes.` }
  const union = new Set<string>()
  const targets = new Set<string>()
  const matching = new Set<string>()
  const unmapped = new Set<string>()
  const kept = new Set(keep.map(minePointKey))
  const terrain = blockIndex(blocks)
  for (const cube of cuboids) {
    const error = cubeBoundsError(cube) || cubePolicyError(cube)
    if (error) return { ...invalid, error }
    const types = cube.block_types && new Set(cube.block_types)
    for (let x = cube.lower.x; x <= cube.upper.x; x++)
      for (let y = cube.lower.y; y <= cube.upper.y; y++)
        for (let z = cube.lower.z; z <= cube.upper.z; z++) {
          const point = { x, y, z }
          const key = minePointKey(point)
          union.add(key)
          if (union.size > MINE_LIMITS.volume)
            return {
              ...invalid,
              error: `Combined cubes can cover at most ${MINE_LIMITS.volume.toLocaleString()} cells.`
            }
          if (kept.has(key)) continue
          targets.add(key)
          const block = indexedBlock(terrain, point)
          if (!block) unmapped.add(key)
          else if (!types || types.has(block.name)) matching.add(key)
        }
  }
  for (const point of painted) {
    const key = minePointKey(point)
    if (kept.has(key)) continue
    targets.add(key)
    if (indexedBlock(terrain, point)?.name === point.block_type) matching.add(key)
  }
  return {
    volume: union.size,
    mapped: matching.size,
    unmapped: unmapped.size,
    error: targets.size ? '' : 'Add a cube or paint at least one cell that isn’t kept.'
  }
}
