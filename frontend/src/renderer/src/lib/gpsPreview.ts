import type { ComputerData } from './worldState'

/** Scope is the current world/dimension; owner and center separate constellations. */
export function gpsPreviewLinks(computers: ComputerData[]): [ComputerData, ComputerData][] {
  const groups = new Map<string, ComputerData[]>()
  for (const row of computers) {
    const center = row.gps_center
    if (row.type !== 'gps' || !center || !row.gps_role || row.owner_id === undefined) continue
    const key = `${row.owner_id}:${center.x}:${center.y}:${center.z}:${row.gps_rotation || 0}`
    const group = groups.get(key) || []
    group.push(row)
    groups.set(key, group)
  }
  const links: [ComputerData, ComputerData][] = []
  for (const group of groups.values()) {
    // Four roles bound the visualization even with unexpected duplicate data.
    const hosts = [...new Map(group.map((row) => [row.gps_role, row])).values()].slice(0, 4)
    const center = hosts.find((host) => host.gps_role === 'center')
    if (!center) continue
    for (const host of hosts) if (host !== center) links.push([center, host])
  }
  return links
}
