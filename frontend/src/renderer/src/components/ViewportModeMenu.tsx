import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { MODE_LABELS, VIEWPORT_MODES, viewportModeShortcut } from '../lib/viewportMode'
import type { InteractionMode } from '../lib/viewportMode'
import '../assets/viewport-modes.css'

export function ViewportModeMenu({
  viewport,
  interactionMode,
  onModeChange,
  enabled,
  selectedTurtle,
  children
}: {
  viewport: RefObject<HTMLDivElement | null>
  interactionMode: InteractionMode
  onModeChange: (mode: InteractionMode) => boolean
  enabled: boolean
  selectedTurtle?: number
  children?: ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const restore = useRef<HTMLElement | null>(null)
  const close = useCallback(() => {
    setOpen(false)
    restore.current?.focus({ preventScroll: true })
  }, [])
  const show = useCallback(() => {
    restore.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : viewport.current
    setOpen(true)
  }, [viewport])
  useEffect(() => {
    if (!enabled) {
      setOpen(false)
      return
    }
    const keydown = (event: KeyboardEvent): void => {
      const target = event.target instanceof Element ? event.target : null
      const editing =
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'
      const blocked = !!document.querySelector(
        '[role="dialog"], [role="alertdialog"], [role="menu"]:not([data-viewport-mode-menu]), [role="listbox"]'
      )
      if (
        !viewportModeShortcut(
          event,
          !!target && !!viewport.current?.contains(target),
          !!target?.closest(editing),
          blocked
        )
      )
        return
      // Capture only this focused-viewport shortcut, never page/editor reload.
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) {
        if (open) close()
        else show()
      }
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  }, [enabled, viewport, open, show, close])
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus()
  }, [open])
  return (
    <>
      <div
        className="viewport-mode-toolbar"
        data-interaction-mode={interactionMode}
        role="toolbar"
        aria-label={`${MODE_LABELS[interactionMode]} mode tools`}
      >
        <button
          type="button"
          onClick={show}
          disabled={!enabled}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-keyshortcuts="Control+r"
        >
          {MODE_LABELS[interactionMode]} Mode <small>Ctrl+R</small>
        </button>
        {interactionMode === 'pathfinding' && (
          <span>
            {selectedTurtle
              ? `Route · #${selectedTurtle} · Place checkpoints; Enter to confirm.`
              : 'Select a turtle to plan a route.'}
          </span>
        )}
        {interactionMode === 'build' && <span>Build planning tools</span>}
        {children}
      </div>
      {open && enabled && (
        <div
          className="viewport-mode-backdrop"
          onPointerDown={(event) => {
            event.stopPropagation()
            if (event.target === event.currentTarget) close()
          }}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div
            className="viewport-mode-radial"
            ref={menu}
            role="menu"
            aria-label="Viewport modes"
            data-viewport-mode-menu
            onKeyDown={(event) => {
              event.stopPropagation()
              if (event.key === 'Escape' || event.key === 'Tab') {
                event.preventDefault()
                close()
                return
              }
              const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
              let next: number | undefined
              if (['ArrowRight', 'ArrowDown'].includes(event.key))
                next = (index + 1) % buttons.length
              if (['ArrowLeft', 'ArrowUp'].includes(event.key))
                next = (index + buttons.length - 1) % buttons.length
              if (event.key === 'Home') next = 0
              if (event.key === 'End') next = buttons.length - 1
              if (next !== undefined) {
                event.preventDefault()
                buttons[next]?.focus()
              }
            }}
          >
            <span className="viewport-mode-center" aria-hidden="true">
              Mode
            </span>
            {VIEWPORT_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                role="menuitemradio"
                aria-checked={interactionMode === mode}
                data-interaction-mode={mode}
                tabIndex={interactionMode === mode ? 0 : -1}
                onClick={() => {
                  // On rejection restore the canvas so existing validation hints remain usable.
                  onModeChange(mode)
                  close()
                }}
              >
                {MODE_LABELS[mode]}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
