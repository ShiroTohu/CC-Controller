import type { BlockData } from '../components/BlockData'
import {
  BlockEdits,
  blockIndex,
  indexedBlock,
  isAirBlock,
  materializeBlocks,
  sameBlockAppearance
} from './blockStore.ts'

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
  fuel?: number | 'unlimited' | null
  auto_refuel?: boolean
  inventory?: Record<string, { name: string; count: number }>
  equipped?: { left?: string; right?: string }
  geo_scanner_equipped?: boolean
  geo_scan_control?: boolean
  geo_scan_in_manual?: boolean
  equipment_locks?: { left?: boolean; right?: boolean }
  equipment_equip?: boolean
  owner_id?: number
  program_control?: boolean
  terminal_control?: boolean
  terminal_ready?: boolean
  manual_control?: boolean
  build_control?: boolean
  update_control?: boolean
  update_available?: boolean
  gps_center?: { x: number; y: number; z: number }
  gps_role?: 'center' | 'east' | 'south' | 'above'
  gps_rotation?: 0 | 90 | 180 | 270
  gps_setup_id?: string | null
  gps_revision?: number
  gps_applied_revision?: number
  gps_pending?: boolean
  gps_config_control?: boolean
  filesystem?: boolean
  file_read?: boolean
  file_edit?: boolean
  program_status?: 'idle' | 'exploring' | 'pausing' | 'busy' | 'manual' | null
  online: boolean
  last_online: string
  game_time?: number
  game_time_observed_at?: number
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
  | { message: 'devices'; data: Pick<WorldState, 'computers' | 'logs'> }
  | { message: 'computer'; data: ComputerData }
  | { message: 'block'; data: BlockData }
  | { message: 'log'; data: TurtleLog }

export const initialWorld: WorldState = { computers: [], blocks: [], logs: [], ready: false }
export const LOG_LIMIT = 200

/** Copy touched chunk indexes once per batch, preserving immutable React snapshots. */
export function worldBatchReducer(state: WorldState, events: WorldEvent[]): WorldState {
  let next = state
  let blocks: BlockEdits | undefined
  let computers: Map<number, ComputerData> | undefined
  let logs: Map<number, TurtleLog> | undefined
  const editBlocks = () => (blocks ||= new BlockEdits(blockIndex(next.blocks)))
  const findBlock = (point: { x: number; y: number; z: number }) =>
    blocks ? blocks.get(point) : indexedBlock(blockIndex(next.blocks), point)

  for (const event of events) {
    switch (event.message) {
      case 'reset':
        next = initialWorld
        blocks = computers = logs = undefined
        break
      case 'devices':
        next = { ...initialWorld, ...event.data, logs: event.data.logs.slice(-LOG_LIMIT) }
        blocks = computers = logs = undefined
        break
      case 'snapshot':
        next = {
          ...event.data,
          blocks: materializeBlocks(blockIndex(event.data.blocks)),
          logs: event.data.logs.slice(-LOG_LIMIT),
          ready: true
        }
        blocks = computers = logs = undefined
        break
      case 'computer': {
        const computer = event.data
        computers ||= new Map(next.computers.map((row) => [row.id, row]))
        computers.set(computer.id, computer)
        editBlocks().delete(computer)
        break
      }
      case 'block': {
        const block = event.data
        const previous = findBlock(block)
        if (isAirBlock(block) || !previous || !sameBlockAppearance(previous, block)) {
          editBlocks().set(block)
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
  const index = blocks?.commit()
  const blockArray =
    index && index !== blockIndex(next.blocks) ? materializeBlocks(index) : next.blocks
  if (blockArray === next.blocks && !computers && !logs) return next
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
