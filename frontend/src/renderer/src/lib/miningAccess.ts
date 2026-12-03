import type { MinePoint, PaintedBlock } from './mineSelection.ts'
import { minePointKey, validBlockId, validMinePoint } from './mineSelection.ts'

export interface AccessEstimate {
  ore_targets: number
  moves: number
  host_rock_digs: number
}

export interface AccessCorridor {
  cells: PaintedBlock[]
  dig_budget: number
}

export interface MiningAccessPreview {
  air_only: AccessEstimate | null
  with_corridor: AccessEstimate | null
  corridor: AccessCorridor | null
}

const air = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'])

export function corridorApprovalError(corridor: AccessCorridor, keep: MinePoint[]): string {
  const kept = new Set(keep.map(minePointKey))
  if (corridor.cells.some((cell) => kept.has(minePointKey(cell))))
    return 'This corridor crosses a kept coordinate and cannot be approved.'
  const hostCells = corridor.cells.filter((cell) => !air.has(cell.block_type))
  if (
    corridor.cells.length > 256 ||
    new Set(corridor.cells.map(minePointKey)).size !== corridor.cells.length ||
    corridor.cells.some((cell) => !validMinePoint(cell) || !validBlockId(cell.block_type)) ||
    !Number.isInteger(corridor.dig_budget) ||
    corridor.dig_budget < 1 ||
    corridor.dig_budget > Math.min(128, hostCells.length)
  )
    return 'The server did not return a valid set of exact access cells and dig budget.'
  return ''
}
