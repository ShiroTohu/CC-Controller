export type TurtleScreenPoint = { id: number; x: number; y: number }
export type TurtleCluster = { ids: number[]; x: number; y: number }

const joinDistance = 62
const leaveDistance = 74

/** Keep nearby screen labels together without joining a chain across the map. */
export function clusterTurtles(
  points: readonly TurtleScreenPoint[],
  previous: readonly TurtleCluster[]
): TurtleCluster[] {
  type Group = TurtleCluster & { anchor: TurtleScreenPoint }
  const earlierAnchors = new Map(
    previous.flatMap(({ ids }) => ids.map((id) => [id, ids[0]] as const))
  )
  const buckets = new Map<string, Group[]>()
  const groups: Group[] = []
  for (const point of [...points].sort((a, b) => a.id - b.id)) {
    const col = Math.floor(point.x / leaveDistance)
    const row = Math.floor(point.y / leaveDistance)
    let group: Group | undefined
    let nearest = Infinity
    for (let x = col - 1; x <= col + 1; x++) {
      for (let y = row - 1; y <= row + 1; y++) {
        for (const candidate of buckets.get(`${x}:${y}`) ?? []) {
          const distance = Math.hypot(point.x - candidate.anchor.x, point.y - candidate.anchor.y)
          const limit =
            earlierAnchors.get(point.id) === candidate.anchor.id ? leaveDistance : joinDistance
          if (distance <= limit && distance < nearest) {
            group = candidate
            nearest = distance
          }
        }
      }
    }
    if (group) {
      group.ids.push(point.id)
      group.x += point.x
      group.y += point.y
    } else {
      const anchor = { anchor: point, ids: [point.id], x: point.x, y: point.y }
      const key = `${col}:${row}`
      const bucket = buckets.get(key)
      if (bucket) bucket.push(anchor)
      else buckets.set(key, [anchor])
      groups.push(anchor)
    }
  }
  return groups
    .filter(({ ids }) => ids.length > 1)
    .map(({ ids, x, y }) => ({ ids, x: x / ids.length, y: y / ids.length }))
}
