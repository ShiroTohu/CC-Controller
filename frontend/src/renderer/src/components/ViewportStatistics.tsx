import { useRef } from 'react'
import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { countViewportGeometry } from '../lib/viewportStatistics'
import type { ViewportStatistics } from '../lib/viewportStatistics'
import { APP_VERSION } from '../lib/appVersion'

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

export function ViewportFpsSampler({ label }: { label: RefObject<HTMLSpanElement | null> }): null {
  const sample = useRef({ startedAt: -1, frames: 0 })
  useFrame(({ clock }) => {
    const current = sample.current
    const now = clock.elapsedTime
    if (current.startedAt < 0) {
      current.startedAt = now
      return
    }
    current.frames++
    const elapsed = now - current.startedAt
    if (elapsed < 0.5) return

    // Update the overlay without rerendering the map.
    const text = `${Math.round(current.frames / elapsed)} FPS`
    if (label.current && label.current.textContent !== text) label.current.textContent = text
    current.startedAt = now
    current.frames = 0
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
      <div className="world-footer-information">
        <span>Blocks: {statistics.blocks.toLocaleString()}</span>
        <span>Turtles: {statistics.turtles.toLocaleString()}</span>
        <span>Vertices: {statistics.vertices.toLocaleString()}</span>
      </div>
      <span className="world-footer-divider" role="separator" aria-orientation="vertical" />
      <span className="app-version" aria-label={`Version ${APP_VERSION}`}>
        v{APP_VERSION}
      </span>
    </footer>
  )
}
