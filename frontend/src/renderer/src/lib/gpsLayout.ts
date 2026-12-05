export type GPSPoint = { x: number; y: number; z: number }
export const gpsOffsets = {
  center: [0, 0, 0],
  east: [8, 0, 0],
  south: [0, 0, 8],
  above: [0, 8, 0]
} as const
export type GPSRole = keyof typeof gpsOffsets
export type GPSRotation = 0 | 90 | 180 | 270
export function gpsHostPoint(center: GPSPoint, role: GPSRole, rotation: GPSRotation = 0): GPSPoint {
  if (![center.x, center.y, center.z].every(Number.isSafeInteger))
    throw new Error('Enter whole-number center coordinates.')
  if (Math.abs(center.x) > 30000000 || Math.abs(center.z) > 30000000 || Math.abs(center.y) > 2048)
    throw new Error('GPS center exceeds world coordinate bounds.')
  let [dx, dy, dz]: number[] = [...gpsOffsets[role]]
  if (![0, 90, 180, 270].includes(rotation))
    throw new Error('Rotate the layout in 90-degree steps.')
  for (let i = 0; i < rotation / 90; i++) [dx, dz] = [-dz, dx]
  const point = { x: center.x + dx, y: center.y + dy, z: center.z + dz }
  if (Math.abs(point.x) > 30000000 || Math.abs(point.z) > 30000000 || Math.abs(point.y) > 2048)
    throw new Error('GPS layout exceeds world coordinate bounds.')
  return point
}
export function gpsRoleName(role: GPSRole, rotation: GPSRotation = 0): string {
  if (role === 'center') return 'Center'
  if (role === 'above') return 'Above'
  const p = gpsHostPoint({ x: 0, y: 0, z: 0 }, role, rotation)
  return p.x > 0 ? 'East' : p.x < 0 ? 'West' : p.z > 0 ? 'South' : 'North'
}
