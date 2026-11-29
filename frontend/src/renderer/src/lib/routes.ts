export type RoutePoint = { x: number; y: number; z: number }
export type RouteAxis = 'x' | 'y' | 'z'
export const routeKey = (p: RoutePoint): string => `${p.x},${p.y},${p.z}`
export function lockRoutePoint(
  p: RoutePoint,
  anchor: RoutePoint,
  axis: RouteAxis | null
): RoutePoint {
  return axis ? { ...anchor, [axis]: p[axis] } : p
}

export function routeActions(
  from: RoutePoint,
  to: RoutePoint,
  direction: string
): { actions: ('up' | 'down' | 'forward' | 'turnRight' | 'turnLeft')[]; direction: string } {
  if (Math.abs(to.x - from.x) + Math.abs(to.y - from.y) + Math.abs(to.z - from.z) !== 1)
    throw new Error('Route cells must be adjacent.')
  const directions = ['north', 'east', 'south', 'west']
  if (!directions.includes(direction)) throw new Error('Correct the turtle facing before routing.')
  if (to.y !== from.y) return { actions: [to.y > from.y ? 'up' : 'down'], direction }
  const next = to.x > from.x ? 'east' : to.x < from.x ? 'west' : to.z > from.z ? 'south' : 'north'
  const turns = (directions.indexOf(next) - directions.indexOf(direction) + 4) % 4
  return {
    actions: [
      ...(turns === 3
        ? ['turnLeft' as const]
        : Array.from({ length: turns }, () => 'turnRight' as const)),
      'forward'
    ],
    direction: next
  }
}
