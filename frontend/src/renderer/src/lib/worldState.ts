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

const blockKey = (block: { x: number; y: number; z: number }) => `${block.x},${block.y},${block.z}`
// Indexes disappear with their immutable block arrays; no second growing world store.
const blockIndexes = new WeakMap<BlockData[], Map<string, BlockData>>()
function indexBlocks(blocks: BlockData[]) {
  let index = blockIndexes.get(blocks)
  if (!index) {
    index = new Map(blocks.map((block) => [blockKey(block), block]))
    blockIndexes.set(blocks, index)
  }
  return index
}

/** Apply a network burst with at most one terrain copy, not one per observation. */
export function worldBatchReducer(state: WorldState, events: WorldEvent[]): WorldState {
  let next = state
  let blocks: Map<string, BlockData> | undefined
  let computers: Map<number, ComputerData> | undefined
  let logs: Map<number, TurtleLog> | undefined
  const editBlocks = () => (blocks ||= new Map(indexBlocks(next.blocks)))
  const findBlock = (key: string) => (blocks || indexBlocks(next.blocks)).get(key)

  for (const event of events) {
    switch (event.message) {
      case 'reset':
        next = initialWorld
        blocks = computers = logs = undefined
        break
      case 'snapshot':
        next = {
          ...event.data,
          blocks: event.data.blocks.filter((block) => !isAir(block)),
          logs: event.data.logs.slice(-LOG_LIMIT),
          ready: true
        }
        blocks = computers = logs = undefined
        break
      case 'computer': {
        const computer = event.data
        computers ||= new Map(next.computers.map((row) => [row.id, row]))
        computers.set(computer.id, computer)
        const key = blockKey(computer)
        if (findBlock(key)) editBlocks().delete(key)
        break
      }
      case 'block': {
        const block = event.data
        const key = blockKey(block)
        const previous = findBlock(key)
        if (isAir(block)) {
          if (previous) editBlocks().delete(key)
        } else if (
          !previous ||
          previous.name !== block.name ||
          previous.direction !== block.direction
        ) {
          editBlocks().set(key, block)
        }
        break
      }
      case 'log':
        logs ||= new Map(next.logs.map((row) => [row.id, row]))
        logs.delete(event.data.id)
        logs.set(event.data.id, event.data)
        if (logs.size > LOG_LIMIT) logs.delete(logs.keys().next().value!)
        break
    }
  }
  if (!blocks && !computers && !logs) return next
  const blockArray = blocks ? [...blocks.values()] : next.blocks
  if (blocks) blockIndexes.set(blockArray, blocks)
  return {
    ...next,
    blocks: blockArray,
    computers: computers ? [...computers.values()].sort((a, b) => a.id - b.id) : next.computers,
    logs: logs ? [...logs.values()] : next.logs
  }
}

export function worldReducer(state: WorldState, event: WorldEvent): WorldState {
  return worldBatchReducer(state, [event])
}
