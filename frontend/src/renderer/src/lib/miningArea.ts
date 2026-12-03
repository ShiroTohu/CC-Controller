import { chunkKey } from './chunkSelection.ts'
import type { ChunkCoordinate } from './chunkSelection.ts'
import { blockIndex, indexedBlock } from './blockStore.ts'
import {
  assessMineSelection,
  cubeBoundsError,
  cubePolicyError,
  MINE_BOUNDS,
  MINE_LIMITS,
  minePointKey,
  validBlockId,
  validMinePoint
} from './mineSelection.ts'
import type { MinePoint, MineSelection, PaintedBlock } from './mineSelection.ts'
import type { BlockData } from '../components/BlockData'
import { TERRAIN_CHUNK_SIZE as CHUNK_SIZE } from './terrainMeshing.ts'

export const MAX_AREA_CELLS = 65_536
export const MAX_AREA_RUNS = 16_384
const CHUNK_AREA = CHUNK_SIZE ** 2
const { min: MIN_Y, max: MAX_Y } = MINE_BOUNDS.y

export interface MiningAreaVolume {
  chunks: ChunkCoordinate[]
  min_y: number
  max_y: number
}

export interface MiningRun {
  readonly y: number
  readonly z: number
  readonly min_x: number
  readonly max_x: number
}

export interface ExactMiningArea {
  readonly runs: readonly MiningRun[]
}

export interface MiningDraftRevision {
  readonly id: string
  readonly revision: number
}

export interface PinnedMiningArea {
  readonly draft: MiningDraftRevision
  readonly region: ExactMiningArea
  readonly name?: string
}

export type MiningArea = MiningAreaVolume | ExactMiningArea

type QuarryPolicy = {
  block_policy: { include: string[]; exclude: string[] }
}

export type ExactQuarryPlan = ExactMiningArea & QuarryPolicy
export type ChunkQuarryPlan = MiningAreaVolume & QuarryPolicy
export type QuarryPlan = ExactQuarryPlan | ChunkQuarryPlan

export type SearchSelection = MiningArea & {
  ore_types: string[]
}

export interface MiningRunShape extends ExactMiningArea {
  readonly block_types: readonly string[] | null
}

export interface MiningJobSelection extends MineSelection {
  readonly run_shapes?: readonly MiningRunShape[]
}

export interface SearchVein {
  anchor: MinePoint
  block_type: string
  blocks: PaintedBlock[]
  fragment?: { vein_anchor: MinePoint; index: number; count: number }
}

export interface SearchPage {
  revision: string
  volume: number
  observed_cells: number
  unobserved_cells: number
  status: string
  source: string
  veins: SearchVein[]
  next_page: number | null
}

export interface ScoutReport {
  source: 'geo_scanner'
  surveyed_cells: number
  observed_ore: number
  radius: number
  center: MinePoint
}

export function footprintError(chunks: ChunkCoordinate[], connected = false): string {
  if (!chunks.length) return 'Select at least one chunk.'
  if (chunks.length * CHUNK_AREA > MAX_AREA_CELLS)
    return `Select at most ${MAX_AREA_CELLS / CHUNK_AREA} chunks.`
  if (
    chunks.some(
      ({ x, z }) =>
        !Number.isInteger(x) ||
        !Number.isInteger(z) ||
        x * CHUNK_SIZE < MINE_BOUNDS.x.min ||
        z * CHUNK_SIZE < MINE_BOUNDS.z.min ||
        (x + 1) * CHUNK_SIZE - 1 > MINE_BOUNDS.x.max ||
        (z + 1) * CHUNK_SIZE - 1 > MINE_BOUNDS.z.max
    )
  )
    return 'Some selected chunks are outside the supported world bounds.'
  const remaining = new Set(chunks.map(chunkKey))
  if (remaining.size !== chunks.length) return 'The footprint contains duplicate chunks.'
  if (!connected) return ''
  const frontier = [chunks[0]]
  remaining.delete(chunkKey(chunks[0]))
  for (const { x, z } of frontier) {
    for (const next of [
      { x: x - 1, z },
      { x: x + 1, z },
      { x, z: z - 1 },
      { x, z: z + 1 }
    ]) {
      if (remaining.delete(chunkKey(next))) frontier.push(next)
    }
  }
  return remaining.size ? 'Quarry needs one footprint connected along chunk edges.' : ''
}

export function areaCellCount(area: MiningArea): number {
  if ('runs' in area) return area.runs.reduce((sum, run) => sum + run.max_x - run.min_x + 1, 0)
  const { chunks, min_y, max_y } = area
  return chunks.length * CHUNK_AREA * (max_y - min_y + 1)
}

export function areaVolumeError(volume: MiningArea): string {
  if ('runs' in volume) return runAreaError(volume)
  const { min_y, max_y } = volume
  if (
    !Number.isInteger(min_y) ||
    !Number.isInteger(max_y) ||
    min_y < MIN_Y ||
    max_y > MAX_Y ||
    min_y > max_y
  )
    return `Use an inclusive Y range from ${MIN_Y} through ${MAX_Y}, with minimum ≤ maximum.`
  return areaCellCount(volume) > MAX_AREA_CELLS
    ? `Reduce the Y range to cover at most ${MAX_AREA_CELLS.toLocaleString()} cells.`
    : ''
}

function runAreaError(area: ExactMiningArea, maxCells = MAX_AREA_CELLS): string {
  if (!area.runs.length) return 'Select at least one block in the exact region.'
  if (area.runs.length > MAX_AREA_RUNS)
    return `The exact region allows at most ${MAX_AREA_RUNS.toLocaleString()} runs.`
  let previous: MiningRun | undefined
  let count = 0
  for (const run of area.runs) {
    const { y, z, min_x, max_x } = run
    if (!validMinePoint({ x: min_x, y, z }) || !validMinePoint({ x: max_x, y, z }) || min_x > max_x)
      return 'The exact region contains an invalid block interval.'
    if (
      previous &&
      (y < previous.y ||
        (y === previous.y && (z < previous.z || (z === previous.z && min_x <= previous.max_x + 1))))
    )
      return 'Exact runs must be sorted, disjoint, and merged where adjacent.'
    count += max_x - min_x + 1
    if (count > maxCells)
      return `The exact region can cover at most ${maxCells.toLocaleString()} cells.`
    previous = run
  }
  return ''
}

/** Pin the review to the selected draft version; the caller has already removed Keep cells. */
export function pinMiningArea(area: PinnedMiningArea): PinnedMiningArea {
  return {
    draft: { ...area.draft },
    region: { runs: area.region.runs.map(({ y, z, min_x, max_x }) => ({ y, z, min_x, max_x })) },
    name: area.name
  }
}

export function assessMiningJobSelection(
  selection: MiningJobSelection,
  blocks: BlockData[]
): ReturnType<typeof assessMineSelection> {
  const { cuboids, run_shapes: shapes, painted, keep } = selection
  if (!shapes?.length) return assessMineSelection(selection, blocks)
  const invalid = (error: string): ReturnType<typeof assessMineSelection> => ({
    error,
    volume: 0,
    mapped: 0,
    unmapped: 0
  })
  if (shapes.length + cuboids.length > MINE_LIMITS.cubes)
    return invalid(`Use at most ${MINE_LIMITS.cubes} shapes.`)
  if (shapes.reduce((sum, shape) => sum + shape.runs.length, 0) > MAX_AREA_RUNS)
    return invalid(`Use at most ${MAX_AREA_RUNS.toLocaleString()} exact runs across Mine shapes.`)
  const union = new Set<string>()
  const matching = new Set<string>()
  const unmapped = new Set<string>()
  const kept = new Set(keep.map(minePointKey))
  const terrain = blockIndex(blocks)
  let hasTarget = false
  const visit = (point: MinePoint, types: ReadonlySet<string> | null): boolean => {
    const key = minePointKey(point)
    union.add(key)
    if (union.size > MINE_LIMITS.volume) return false
    if (!kept.has(key)) {
      hasTarget = true
      const block = indexedBlock(terrain, point)
      if (!block) unmapped.add(key)
      else if (!types || types.has(block.name)) matching.add(key)
    }
    return true
  }
  const unionError = `Combined shapes can cover at most ${MINE_LIMITS.volume.toLocaleString()} cells.`
  for (const cube of cuboids) {
    const error = cubeBoundsError(cube) || cubePolicyError(cube)
    if (error) return invalid(error)
    const types = cube.block_types && new Set(cube.block_types)
    for (let y = cube.lower.y; y <= cube.upper.y; y++)
      for (let z = cube.lower.z; z <= cube.upper.z; z++)
        for (let x = cube.lower.x; x <= cube.upper.x; x++)
          if (!visit({ x, y, z }, types)) return invalid(unionError)
  }
  for (const shape of shapes) {
    const names = shape.block_types
    if (
      names &&
      (!names.length ||
        names.length > MINE_LIMITS.points ||
        names.some((type) => !validBlockId(type)))
    )
      return invalid('Choose All permitted blocks or a valid list of selected block types.')
    const error = runAreaError(shape, MINE_LIMITS.volume)
    if (error) return invalid(error)
    const types = names && new Set(names)
    for (const { y, z, min_x, max_x } of shape.runs)
      for (let x = min_x; x <= max_x; x++)
        if (!visit({ x, y, z }, types)) return invalid(unionError)
  }
  for (const point of painted) {
    const key = minePointKey(point)
    if (kept.has(key)) continue
    hasTarget = true
    if (indexedBlock(terrain, point)?.name === point.block_type) matching.add(key)
  }
  return {
    error: hasTarget ? '' : 'Add a shape or paint at least one cell that isn’t kept.',
    volume: union.size,
    mapped: matching.size,
    unmapped: unmapped.size
  }
}

/** Freeze exactly the selected chunks, without filling holes or gaps. */
export function snapshotArea(chunks: ChunkCoordinate[], viewY: number): MiningAreaVolume {
  const height = Math.min(64, Math.floor(MAX_AREA_CELLS / (chunks.length * CHUNK_AREA)))
  const min_y = Math.max(
    MIN_Y,
    Math.min(MAX_Y - height + 1, Math.round(viewY) - Math.floor(height / 2))
  )
  return { chunks: chunks.map(({ x, z }) => ({ x, z })), min_y, max_y: min_y + height - 1 }
}

/** Changes to a later page cannot silently replace an already reviewed type. */
export function mergeExactTargets(
  current: PaintedBlock[],
  additions: PaintedBlock[]
): { targets: PaintedBlock[]; error: string } {
  const points = new Map(current.map((block) => [minePointKey(block), block]))
  for (const block of additions) {
    if (!validMinePoint(block) || !validBlockId(block.block_type))
      return { targets: current, error: 'A Search target has an invalid coordinate or block type.' }
    const key = minePointKey(block)
    const existing = points.get(key)
    if (existing && existing.block_type !== block.block_type)
      return {
        targets: current,
        error: `Different block types were selected at ${key}. Remove the earlier selection first.`
      }
    const { x, y, z, block_type } = block
    points.set(key, { x, y, z, block_type })
    if (points.size > MINE_LIMITS.points)
      return {
        targets: current,
        error: `Choose at most ${MINE_LIMITS.points} exact painted targets per Mine draft.`
      }
  }
  return { targets: [...points.values()], error: '' }
}
