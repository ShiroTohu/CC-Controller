import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { compassDirections, projectCompass } from '../lib/compass'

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
    for (const point of points.sort((a, b) => a.depth - b.depth)) {
      const group = svg.querySelector(`[data-direction="${point.label}"]`)
      if (group) svg.querySelector('.compass-labels')?.appendChild(group)
    }
  })
  return null
}

export function ViewportCompass({ compass }: { compass: CompassRef }): React.JSX.Element {
  return (
    <div
      className="viewport-compass"
      role="img"
      aria-label="Camera orientation: north −Z, east +X, south +Z, west −X, up +Y"
    >
      <svg ref={compass} viewBox="-76 -76 152 152" aria-hidden="true">
        <circle r="70" className="compass-background" />
        <ellipse rx="48" ry="48" className="compass-rim" />
        {compassDirections.map((direction) => (
          <line
            key={direction.label}
            data-axis={direction.label}
            x1="0"
            y1="0"
            x2="0"
            y2="0"
            stroke={direction.color}
          />
        ))}
        <circle r="3" fill="#ddd" />
        <g className="compass-labels">
          {compassDirections.map((direction) => (
            <g key={direction.label} data-direction={direction.label}>
              <circle
                r={direction.label === 'Up' ? 13 : 11}
                fill="#202020"
                stroke={direction.color}
              />
              <text fill={direction.color} textAnchor="middle" dominantBaseline="central">
                {direction.label}
              </text>
            </g>
          ))}
        </g>
      </svg>
      <span>N −Z · E +X</span>
    </div>
  )
}
