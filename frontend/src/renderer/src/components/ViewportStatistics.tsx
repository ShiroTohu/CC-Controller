import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { countViewportGeometry } from '../lib/viewportStatistics'
import type { ViewportStatistics } from '../lib/viewportStatistics'

/** Sample at 4 Hz rather than triggering a React render on every camera frame. */
export function ViewportStatisticsSampler({
  onChange
}: {
  onChange: (statistics: ViewportStatistics) => void
}): null {
  const elapsed = useRef(0.25)
  const previous = useRef<ViewportStatistics | null>(null)
  useFrame(({ scene, camera }, delta) => {
    elapsed.current += delta
    if (elapsed.current < 0.25) return
    elapsed.current = 0
    const next = countViewportGeometry(scene, camera)
    const last = previous.current
    if (
      !last ||
      next.blocks !== last.blocks ||
      next.turtles !== last.turtles ||
      next.vertices !== last.vertices
    ) {
      previous.current = next
      onChange(next)
    }
  })
  return null
}

export function ViewportStatisticsFooter({
  statistics
}: {
  statistics: ViewportStatistics
}): React.JSX.Element {
  return (
    <footer
      className="world-footer"
      aria-label="Viewport statistics"
      title="Blocks count mapped solid cells intersecting the camera view, including occluded cells. Vertices count geometry position entries in visible terrain chunks and turtle meshes, not unmerged cubes. Grid and GUI helpers are excluded."
    >
      <span>Blocks: {statistics.blocks.toLocaleString()}</span>
      <span>Turtles: {statistics.turtles.toLocaleString()}</span>
      <span>Vertices: {statistics.vertices.toLocaleString()}</span>
    </footer>
  )
}
