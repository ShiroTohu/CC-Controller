import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  DEFAULT_EXPLORER_RATIO,
  SIDEBAR_DIVIDER_SIZE,
  SIDEBAR_SPLIT_KEY,
  fitSidebarSplit,
  parseSidebarSplit
} from '../lib/sidebarSplit'

export function DevicePanelSplit({
  explorer,
  diagnostics,
  diagnosticsLabel = 'Selected device diagnostics',
  diagnosticsNavigation,
  children,
  inert = false
}: {
  explorer: ReactNode
  diagnostics: ReactNode
  diagnosticsLabel?: string
  diagnosticsNavigation?: ReactNode
  children?: ReactNode
  inert?: boolean
}): React.JSX.Element {
  const container = useRef<HTMLDivElement>(null)
  const drag = useRef<{ y: number; height: number } | null>(null)
  const explorerId = useId(),
    diagnosticsId = useId()
  const [height, setHeight] = useState(0)
  const [ratio, setRatio] = useState(() => {
    try {
      return parseSidebarSplit(localStorage.getItem(SIDEBAR_SPLIT_KEY))
    } catch {
      return DEFAULT_EXPLORER_RATIO
    }
  })
  const fitted = fitSidebarSplit(ratio, height)
  useLayoutEffect(() => {
    const element = container.current!
    const measure = () => setHeight(element.getBoundingClientRect().height)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_SPLIT_KEY, JSON.stringify(ratio))
    } catch {
      /* The divider still works without browser storage. */
    }
  }, [ratio])
  const resize = (pixels: number) => {
    if (!fitted.available) return
    const next = Math.max(fitted.minimum, Math.min(fitted.maximum, pixels))
    setRatio(next / fitted.available)
  }
  const reset = () => setRatio(DEFAULT_EXPLORER_RATIO)

  return (
    <div
      className="device-panel-body"
      inert={inert}
      ref={container}
      style={{ gridTemplateRows: `${fitted.explorer}px ${SIDEBAR_DIVIDER_SIZE}px minmax(0, 1fr)` }}
    >
      <section id={explorerId} className="device-explorer-pane" aria-label="Device list">
        {explorer}
      </section>
      <div
        className="panel-resizer device-details-resizer"
        role="separator"
        tabIndex={0}
        aria-label="Resize explorer and diagnostics"
        aria-orientation="horizontal"
        aria-controls={`${explorerId} ${diagnosticsId}`}
        aria-valuemin={fitted.available ? Math.round((fitted.minimum / fitted.available) * 100) : 0}
        aria-valuemax={
          fitted.available ? Math.round((fitted.maximum / fitted.available) * 100) : 100
        }
        aria-valuenow={Math.round(
          (fitted.available ? fitted.explorer / fitted.available : ratio) * 100
        )}
        aria-valuetext={`${Math.round((fitted.available ? fitted.explorer / fitted.available : ratio) * 100)}% explorer`}
        title="Drag or use Up/Down to resize; double-click or Home resets to 25%"
        onDoubleClick={reset}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.preventDefault()
          event.currentTarget.focus()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { y: event.clientY, height: fitted.explorer }
        }}
        onPointerMove={(event) => {
          if (drag.current) resize(drag.current.height + event.clientY - drag.current.y)
        }}
        onPointerUp={(event) => {
          drag.current = null
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onKeyDown={(event) => {
          if (event.key === 'Home') {
            event.preventDefault()
            reset()
          } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault()
            resize(
              fitted.explorer + (event.key === 'ArrowDown' ? 1 : -1) * (event.shiftKey ? 50 : 10)
            )
          }
        }}
      />
      <div className="device-preview-pane">
        {diagnosticsNavigation}
        <article
          id={diagnosticsId}
          className="selected-device-diagnostics"
          tabIndex={-1}
          aria-label={diagnosticsLabel}
        >
          {children}
          {diagnostics}
        </article>
      </div>
    </div>
  )
}
