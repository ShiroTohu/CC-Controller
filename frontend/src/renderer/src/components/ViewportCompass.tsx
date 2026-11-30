import type { RefObject } from 'react'
import { useEffect } from 'react'
import { useFrame } from '@react-three/fiber'
import { compassDirections, projectCompass } from '../lib/compass'
import type { CompassDirection } from '../lib/compass'

type CompassRef = RefObject<SVGSVGElement | null>

/** Update SVG directly: camera motion should not trigger React renders of the world. */
export function CompassCamera({ compass }: { compass: CompassRef }): null {
  useFrame(({ camera }) => {
    const svg = compass.current
    if (!svg) return
    const points = projectCompass(camera.quaternion)
    for (const point of points) {
      const group = svg.querySelector<SVGGElement>(`[data-direction="${point.label}"]`)
      if (!group) continue
      group.setAttribute('transform', `translate(${point.x} ${point.y})`)
      group.setAttribute('opacity', point.depth < -0.1 ? '0.5' : '1')
      const line = svg.querySelector(`[data-axis="${point.label}"]`)
      line?.setAttribute('x2', String(point.x))
      line?.setAttribute('y2', String(point.y))
    }
    // Far labels first, near labels last, including when looking along an axis.
    const labels = svg.querySelector('.compass-labels')
    if (labels && !svg.hasAttribute('data-compass-pressed')) {
      for (const [index, point] of points.sort((a, b) => a.depth - b.depth).entries()) {
        const group = svg.querySelector(`[data-direction="${point.label}"]`)
        const atIndex = labels.children[index]
        if (group && group !== atIndex) labels.insertBefore(group, atIndex || null)
      }
    }
  })
  return null
}

export function ViewportCompass({
  compass,
  onView,
  xyz
}: {
  compass: CompassRef
  onView: (direction: CompassDirection) => void
  xyz: boolean
}): React.JSX.Element {
  useEffect(() => {
    let releaseFrame = 0
    const release = (): void => {
      cancelAnimationFrame(releaseFrame)
      releaseFrame = requestAnimationFrame(() =>
        compass.current?.removeAttribute('data-compass-pressed')
      )
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    return () => {
      cancelAnimationFrame(releaseFrame)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
    }
  }, [compass])
  return (
    <div className="viewport-compass" role="group" aria-label="Camera orientation controls">
      <svg ref={compass} viewBox="-76 -76 152 152">
        {compassDirections.map((direction) => (
          <line
            key={direction.label}
            data-axis={direction.label}
            x1="0"
            y1="0"
            x2="0"
            y2="0"
            stroke={`var(--gizmo-axis-${direction.axis.slice(-1).toLowerCase()})`}
          />
        ))}
        <g className="compass-labels">
          {compassDirections.map((direction) => (
            <g
              key={direction.label}
              data-direction={direction.label}
              role="button"
              tabIndex={0}
              aria-label={`View from ${xyz ? `${direction.axis.startsWith('+') ? 'positive' : 'negative'} ${direction.axis.slice(1)}` : direction.label}`}
              onPointerDown={(event) => {
                event.stopPropagation()
                compass.current?.setAttribute('data-compass-pressed', '')
              }}
              onClick={(event) => {
                event.stopPropagation()
                compass.current?.removeAttribute('data-compass-pressed')
                onView(direction)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  event.stopPropagation()
                  onView(direction)
                }
              }}
            >
              <title>{`View from ${xyz ? `${direction.axis.startsWith('+') ? 'positive' : 'negative'} ${direction.axis.slice(1)}` : direction.label}`}</title>
              <circle
                r={xyz || direction.label.length > 1 ? 16 : 11}
                fill="var(--surface-bg)"
                stroke={`var(--gizmo-axis-${direction.axis.slice(-1).toLowerCase()})`}
                strokeWidth={2}
              />
              {(!xyz || direction.axis.startsWith('+')) && (
                <text fill="var(--fg)" textAnchor="middle" dominantBaseline="central">
                  {xyz ? direction.axis.slice(1) : direction.label}
                </text>
              )}
            </g>
          ))}
        </g>
      </svg>
    </div>
  )
}
