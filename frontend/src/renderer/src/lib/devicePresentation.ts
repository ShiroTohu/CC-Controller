import type { ComputerData } from './worldState'
import type { StreamStatus } from '../hooks/useWorldStream'

export const GPS_GROUP_NAME = 'GPS'
export const EXPLORER_ROW_HEIGHT = 28

export const deviceName = (computer: ComputerData): string =>
  computer.label ||
  `${computer.type === 'gps' ? 'GPS' : computer.type === 'turtle' ? 'Turtle' : 'Computer'} #${computer.id}`
export const deviceType = (computer: ComputerData): string =>
  computer.type === 'gps'
    ? 'GPS host'
    : computer.type === 'turtle'
      ? 'Turtle'
      : computer.type === 'computer'
        ? 'Computer'
        : computer.type
export const connection = (computer: ComputerData, status: StreamStatus): string =>
  status !== 'live' ? 'Unknown' : computer.online ? 'Online' : 'Offline'

export function hasGeoScanner(computer: ComputerData): boolean {
  const item = 'advancedperipherals:geo_scanner'
  return (
    computer.geo_scanner_equipped ??
    (computer.equipped?.left === item || computer.equipped?.right === item)
  )
}

export function connectionDescription(computer: ComputerData, status: StreamStatus): string {
  if (status === 'connecting') return 'Unknown — Connecting to the world stream.'
  if (status === 'syncing') return 'Unknown — Synchronizing world data.'
  if (status === 'reconnecting')
    return 'Unknown — World stream disconnected; reconnecting. Device status cannot be confirmed.'
  // The server reports presence, not a device-specific disconnect reason.
  return computer.online
    ? 'Online'
    : 'Offline — Device is not connected. No disconnect reason was reported.'
}

export function deviceMatchesSearch(computer: ComputerData, query: string): boolean {
  return matchesExplorerName(
    `${deviceName(computer)} #${computer.id} ${deviceType(computer)}`,
    query
  )
}

export function matchesExplorerName(name: string, query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const text = name.toLowerCase()
  return terms.every((term) => text.includes(term))
}
