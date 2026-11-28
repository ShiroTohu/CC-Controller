import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  DEFAULT_PANEL_SIZES,
  PANEL_SIZES_KEY,
  fitPanelSizes,
  parsePanelSizes
} from '../lib/panelSizes'

export function ResizableWorldLayout({
  children,
  filesActive = false,
  filesPanel
}: {
  children: ReactNode
  filesActive?: boolean
  filesPanel?: ReactNode
}): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const [bounds, setBounds] = useState({
    width: window.innerWidth,
    height: window.innerHeight - 32,
    footerHeight: 26
  })
  const [sizes, setSizes] = useState(() => {
    try {
      return parsePanelSizes(localStorage.getItem(PANEL_SIZES_KEY))
    } catch {
      return { ...DEFAULT_PANEL_SIZES }
    }
  })
  const drag = useRef<{
    panel: 'diagnostics' | 'logs'
    start: number
    size: number
    mobile: boolean
  } | null>(null)
  const fitted = fitPanelSizes(sizes, bounds.width, bounds.height)
  const [filesWidth, setFilesWidth] = useState(240)
  const filesDrag = useRef<{ start: number; size: number } | null>(null)
  const filesMaximum = Math.max(
    100,
    Math.min(600, bounds.width - (fitted.mobile ? 0 : fitted.diagnostics + 6) - 166)
  )
  const filesSize = Math.min(filesWidth, filesMaximum)
  const resizeFiles = (value: number): void =>
    setFilesWidth(Math.max(100, Math.min(filesMaximum, value)))

  useEffect(() => {
    const element = root.current!
    const footer = element.querySelector('.world-footer')
    const measure = (): void =>
      setBounds({
        width: element.clientWidth,
        height: Math.max(0, element.clientHeight - (footer?.getBoundingClientRect().height || 0)),
        footerHeight: footer?.getBoundingClientRect().height || 26
      })
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (footer) observer.observe(footer)
    measure()
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(PANEL_SIZES_KEY, JSON.stringify(sizes))
    } catch {
      /* Resizing still works when browser storage is unavailable. */
    }
  }, [sizes])

  const update = (panel: 'diagnostics' | 'logs', value: number, mobile: boolean): void => {
    const key = mobile ? (panel === 'logs' ? 'mobileLogs' : 'mobileDiagnostics') : panel
    setSizes((current) => {
      if (mobile) {
        const fitted = fitPanelSizes(current, bounds.width, bounds.height)
        const other = panel === 'logs' ? fitted.diagnostics : fitted.logs
        const maximum = Math.max(0, bounds.height - 132 - other)
        return {
          ...current,
          mobileDiagnostics: fitted.diagnostics,
          mobileLogs: fitted.logs,
          [key]: Math.min(maximum, Math.max(Math.min(80, maximum), value))
        }
      }
      const next = fitPanelSizes({ ...current, [key]: value }, bounds.width, bounds.height)
      return { ...current, [key]: next[panel] }
    })
  }

  const handle = (panel: 'diagnostics' | 'logs'): React.JSX.Element => {
    const horizontal = fitted.mobile || panel === 'logs'
    return (
      <div
        className={`panel-resizer ${panel}-resizer`}
        role="separator"
        tabIndex={0}
        aria-label={`Resize ${panel === 'logs' ? 'log' : 'diagnostics'} panel`}
        aria-orientation={horizontal ? 'horizontal' : 'vertical'}
        aria-valuemin={0}
        aria-valuemax={Math.round(horizontal ? bounds.height : bounds.width)}
        aria-valuenow={Math.round(fitted[panel])}
        title="Drag or use arrow keys to resize; double-click to reset"
        onDoubleClick={() => setSizes({ ...DEFAULT_PANEL_SIZES })}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.preventDefault()
          event.currentTarget.focus()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = {
            panel,
            start: horizontal ? event.clientY : event.clientX,
            size: fitted[panel],
            mobile: fitted.mobile
          }
        }}
        onPointerMove={(event) => {
          const active = drag.current
          if (!active || active.panel !== panel || active.mobile !== fitted.mobile) return
          const coordinate = horizontal ? event.clientY : event.clientX
          update(panel, active.size + active.start - coordinate, active.mobile)
        }}
        onPointerUp={(event) => {
          drag.current = null
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
        onKeyDown={(event) => {
          const decrease = horizontal ? 'ArrowDown' : 'ArrowRight'
          const increase = horizontal ? 'ArrowUp' : 'ArrowLeft'
          if (event.key === 'Home') {
            event.preventDefault()
            setSizes({ ...DEFAULT_PANEL_SIZES })
            return
          }
          if (event.key !== decrease && event.key !== increase) return
          event.preventDefault()
          update(
            panel,
            fitted[panel] + (event.key === increase ? 1 : -1) * (event.shiftKey ? 50 : 10),
            fitted.mobile
          )
        }}
      />
    )
  }

  return (
    <div
      ref={root}
      className="world-layout"
      data-files-open={filesActive || undefined}
      style={
        {
          '--diagnostics-size': `${fitted.diagnostics}px`,
          '--logs-size': `${fitted.logs}px`,
          '--world-footer-height': `${bounds.footerHeight}px`,
          '--files-size': `${filesSize}px`
        } as CSSProperties
      }
    >
      {children}
      {filesPanel && (
        <div className="workspace-files-column" hidden={!filesActive}>
          {filesPanel}
        </div>
      )}
      {filesActive && (
        <div
          className="panel-resizer files-resizer"
          role="separator"
          tabIndex={0}
          aria-label="Resize file panel"
          aria-orientation="vertical"
          aria-valuemin={100}
          aria-valuemax={Math.round(filesMaximum)}
          aria-valuenow={Math.round(filesSize)}
          title="Drag or use arrow keys to resize; double-click to reset"
          onDoubleClick={() => setFilesWidth(240)}
          onPointerDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.currentTarget.focus()
            event.currentTarget.setPointerCapture(event.pointerId)
            filesDrag.current = { start: event.clientX, size: filesSize }
          }}
          onPointerMove={(event) => {
            if (filesDrag.current)
              resizeFiles(filesDrag.current.size + event.clientX - filesDrag.current.start)
          }}
          onPointerUp={(event) => {
            filesDrag.current = null
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId)
          }}
          onPointerCancel={() => {
            filesDrag.current = null
          }}
          onLostPointerCapture={() => {
            filesDrag.current = null
          }}
          onKeyDown={(event) => {
            if (event.key === 'Home') {
              event.preventDefault()
              setFilesWidth(240)
              return
            }
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            resizeFiles(
              filesSize + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 50 : 10)
            )
          }}
        />
      )}
      {handle('diagnostics')}
      {handle('logs')}
    </div>
  )
}
