import type { BlockData } from '../components/BlockData'

export interface ComputerData {
  id: number
  label: string
  type: string
  x: number
  y: number
  z: number
  direction: string | null
  turn_duration_ms?: number | null
  exploration_status?: string
  exploration_reason?: string
  online: boolean
  last_online: string
}

export interface TurtleLog {
  id: number
  computer_id: number
  level: 'debug' | 'info' | 'warning' | 'error'
  message: string
  timestamp: string
}

export interface WorldState {
  computers: ComputerData[]
  blocks: BlockData[]
  logs: TurtleLog[]
  ready: boolean
}

export type WorldEvent =
  | { message: 'reset'; data: Record<string, never> }
  | { message: 'snapshot'; data: Omit<WorldState, 'ready'> }
  | { message: 'computer'; data: ComputerData }
  | { message: 'block'; data: BlockData }
  | { message: 'log'; data: TurtleLog }

export const initialWorld: WorldState = { computers: [], blocks: [], logs: [], ready: false }
export const LOG_LIMIT = 200
const isAir = (block: BlockData) =>
  ['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'].includes(block.name)

export function worldReducer(state: WorldState, event: WorldEvent): WorldState {
  switch (event.message) {
    case 'reset':
      return initialWorld
    case 'snapshot':
      return {
        ...event.data,
        blocks: event.data.blocks.filter((block) => !isAir(block)),
        logs: event.data.logs.slice(-LOG_LIMIT),
        ready: true
      }
    case 'computer': {
      const computer = event.data
      return {
        ...state,
        computers: [...state.computers.filter((row) => row.id !== computer.id), computer].sort(
          (a, b) => a.id - b.id
        ),
        // The turtle now occupies this cell; a previous observation is stale.
        blocks: state.blocks.some(
          (block) => block.x === computer.x && block.y === computer.y && block.z === computer.z
        )
          ? state.blocks.filter(
              (block) => block.x !== computer.x || block.y !== computer.y || block.z !== computer.z
            )
          : state.blocks
      }
    }
    case 'block': {
      const block = event.data
      return {
        ...state,
        blocks: [
          ...state.blocks.filter(
            (row) => row.x !== block.x || row.y !== block.y || row.z !== block.z
          ),
          ...(!isAir(block) ? [block] : [])
        ]
      }
    }
    case 'log':
      return {
        ...state,
        logs: [...state.logs.filter((row) => row.id !== event.data.id), event.data].slice(
          -LOG_LIMIT
        )
      }
    default:
      return state
  }
}
