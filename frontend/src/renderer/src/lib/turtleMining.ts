import type { BlockData } from '../components/BlockData'
import type { ComputerData } from './worldState'
import type { MinePoint } from './mineSelection'
import { validMinePoint } from './mineSelection.ts'
import type { MiningConfirmation } from '../hooks/useMiningJobs'

/** A context-menu target is a frozen mapped block, never a new draft or an assignment picker. */
export function immediateMineRequest(
  turtle: ComputerData,
  block: BlockData,
  deposit_point?: MinePoint
): MiningConfirmation {
  if (!validMinePoint(turtle) || !validMinePoint(block))
    throw new Error('A valid turtle pose and mapped block are required.')
  if (deposit_point && !validMinePoint(deposit_point))
    throw new Error('Enter valid integer deposit coordinates.')
  return {
    kind: 'mine',
    computer_id: turtle.id,
    expected_home: { x: turtle.x, y: turtle.y, z: turtle.z },
    ...(deposit_point ? { deposit_point } : {}),
    selection: {
      cuboids: [],
      painted: [{ x: block.x, y: block.y, z: block.z, block_type: block.name }],
      keep: [],
      include_unmapped: false
    }
  }
}
