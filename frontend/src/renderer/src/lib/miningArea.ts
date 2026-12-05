import { chunkKey } from './chunkSelection.ts'
import type { ChunkCoordinate } from './chunkSelection.ts'
import {
  MINE_BOUNDS,
  MINE_LIMITS,
  minePointKey,
  validBlockId,
  validMinePoint
} from './mineSelection.ts'
import type { MinePoint, PaintedBlock } from './mineSelection.ts'
import type { MiningRun } from './miningGeometry.ts'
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

export interface ExactMiningArea {
  readonly runs: readonly MiningRun[]
}

export interface MiningDraftRevision {
  readonly id: string
  readonly revision: object | number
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

function runAreaError(area: ExactMiningArea): string {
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
    if (count > MAX_AREA_CELLS)
      return `The exact region can cover at most ${MAX_AREA_CELLS.toLocaleString()} cells.`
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
