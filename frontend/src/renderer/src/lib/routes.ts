export type RoutePoint = { x: number; y: number; z: number }
export type RouteAxis = 'x' | 'y' | 'z'
export type RouteConstraint = { axis: RouteAxis; plane: boolean } | null
export function toggleRouteConstraint(
  current: RouteConstraint,
  axis: RouteAxis,
  plane: boolean
): RouteConstraint {
  return current?.axis === axis && current.plane === plane ? null : { axis, plane }
}
export function routeGuides(
  point: RoutePoint,
  constraint: RouteConstraint
): {
  axis: RouteAxis
  color: string
  points: [number, number, number][]
}[] {
  if (!constraint) return []
  const colors = { x: '#e06c75', y: '#98c379', z: '#61afef' }
  return (['x', 'y', 'z'] as RouteAxis[])
    .filter((axis) => (constraint.plane ? axis !== constraint.axis : axis === constraint.axis))
    .map((axis) => {
      const a = { ...point, [axis]: point[axis] - 256 },
        b = { ...point, [axis]: point[axis] + 256 }
      return {
        axis,
        color: colors[axis],
        points: [
          [a.x, a.y, a.z],
          [b.x, b.y, b.z]
        ]
      }
    })
}
export function routeLines(
  path: RoutePoint[],
  unknown: boolean[]
): { points: [number, number, number][]; dashed: boolean }[] {
  const runs: { points: [number, number, number][]; dashed: boolean }[] = []
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i],
      dashed = !!unknown[i - 1] || !!unknown[i]
    let run = runs.at(-1)
    if (!run || run.dashed !== dashed) {
      run = { points: [[a.x, a.y, a.z]], dashed }
      runs.push(run)
    }
    run.points.push([b.x, b.y, b.z])
  }
  return runs
}
export const routeKey = (p: RoutePoint): string => `${p.x},${p.y},${p.z}`
export function lockRoutePoint(
  p: RoutePoint,
  anchor: RoutePoint,
  axis: RouteAxis | null,
  plane = false
): RoutePoint {
  return axis ? (plane ? { ...p, [axis]: anchor[axis] } : { ...anchor, [axis]: p[axis] }) : p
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
