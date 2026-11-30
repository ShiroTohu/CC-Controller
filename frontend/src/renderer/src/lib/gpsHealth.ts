import type { ComputerData } from './worldState'

/** Controller readiness only; an in-game GPS locate test still verifies the signal. */
export function gpsExplorerReady(computers: ComputerData[], live: boolean): boolean {
  const hosts = computers.filter((row) => row.type === 'gps')
  if (
    !live ||
    hosts.length < 4 ||
    hosts.some(
      (row) =>
        !row.online ||
        row.gps_pending ||
        row.gps_revision === 0 ||
        (row.gps_revision !== undefined && row.gps_applied_revision !== row.gps_revision)
    )
  )
    return false
  const setups = new Map<string, Set<string>>()
  for (const host of hosts) {
    if (!host.gps_setup_id) continue
    const key = `${host.owner_id}:${host.gps_setup_id}`
    const roles = setups.get(key) || new Set<string>()
    if (host.gps_role) roles.add(host.gps_role)
    setups.set(key, roles)
  }
  return [...setups.values()].every((roles) =>
    ['center', 'east', 'south', 'above'].every((role) => roles.has(role))
  )
}
