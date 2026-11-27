import type { ComputerData } from './worldState'
import type { StreamStatus } from '../hooks/useWorldStream'

export const deviceName = (computer: ComputerData): string =>
  computer.label || `${computer.type === 'turtle' ? 'Turtle' : 'Computer'} #${computer.id}`
export const deviceType = (computer: ComputerData): string =>
  computer.type === 'turtle' ? 'Turtle' : computer.type === 'computer' ? 'Computer' : computer.type
export const connection = (computer: ComputerData, status: StreamStatus): string =>
  status !== 'live' ? 'Unknown' : computer.online ? 'Online' : 'Offline'
