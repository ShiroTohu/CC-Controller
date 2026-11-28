import { useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { CompassDirection } from '../lib/compass'
import { ViewportCompass } from './ViewportCompass'
import { ViewportIconMenu } from './ViewportIconMenu'
import { ViewportClock } from './ViewportClock'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'

/** Keep orientation controls inside the map even when the log/sidebar panes grow. */
export function ViewportOrientation({
  compass,
  onView,
  xyz,
  computers = [],
  status = 'connecting',
  onSelectTurtle
}: {
  compass: RefObject<SVGSVGElement | null>
  onView: (direction: CompassDirection) => void
  xyz: boolean
  computers?: ComputerData[]
  status?: StreamStatus
  onSelectTurtle?: (computer: ComputerData) => void
}): React.JSX.Element {
  const container = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  useLayoutEffect(() => {
    const parent = container.current!.parentElement!
    const measure = (): void => {
      const style = getComputedStyle(parent)
      const footer = parseFloat(style.getPropertyValue('--world-footer-height')) || 26
      const gizmo = parseFloat(style.getPropertyValue('--viewport-gizmo-size')) || 86
      // Three 32px buttons, gaps, padding and border make a 114px strip.
      setScale(
        Math.max(
          0,
          Math.min(
            1,
            (parent.clientHeight - footer - 20) / (gizmo + 8 + 114),
            (parent.clientWidth - 20) / (gizmo + 106)
          )
        )
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    measure()
    return () => observer.disconnect()
  }, [])
  return (
    <div className="viewport-orientation" ref={container} style={{ transform: `scale(${scale})` }}>
      <ViewportClock computers={computers} status={status} onSelectTurtle={onSelectTurtle} />
      <ViewportCompass compass={compass} onView={onView} xyz={xyz} />
      <ViewportIconMenu />
    </div>
  )
}
