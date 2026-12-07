import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  IconChartDonut,
  IconCheck,
  IconChevronDown,
  IconCube,
  IconPick,
  IconPointer2,
  IconRouteSquare2
} from '@tabler/icons-react'
import { DropdownSurface } from './DropdownSurface'
import { MODE_LABELS, VIEWPORT_MODES, viewportModeShortcut } from '../lib/viewportMode'
import type { InteractionMode } from '../lib/viewportMode'
import '../assets/viewport-modes.css'

const modeIcons = {
  object: IconPointer2,
  mining: IconPick,
  build: IconCube,
  pathfinding: IconRouteSquare2
}
const wheelKeys: Record<string, InteractionMode | undefined> = {
  ArrowUp: 'object',
  ArrowRight: 'mining',
  ArrowDown: 'build',
  ArrowLeft: 'pathfinding',
  Home: 'object',
  End: 'pathfinding'
}
// The north segment of a 320 × 320 ring, rotated for the other three modes.
const wheelSegment = 'M55 47.4 A154 154 0 0 1 265 47.4 L202.3 114.65 A62 62 0 0 0 117.7 114.65 Z'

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
  const ActiveIcon = modeIcons[interactionMode]
  return (
    <>
      <div
        className="viewport-mode-toolbar"
        data-interaction-mode={interactionMode}
        role="toolbar"
        aria-label={`${MODE_LABELS[interactionMode]} mode tools`}
      >
        <div className="viewport-mode-switch">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                disabled={!enabled}
                aria-label={`Viewport mode: ${MODE_LABELS[interactionMode]}`}
              >
                <ActiveIcon className="viewport-mode-icon" size={16} aria-hidden="true" />
                {MODE_LABELS[interactionMode]} Mode
                <IconChevronDown size={13} aria-hidden="true" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownSurface
                className="explorer-view-menu"
                align="start"
                collisionPadding={8}
                aria-label="Viewport mode choices"
              >
                <DropdownMenu.RadioGroup value={interactionMode}>
                  {VIEWPORT_MODES.map((mode) => {
                    const Icon = modeIcons[mode]
                    return (
                      <DropdownMenu.RadioItem
                        className="explorer-view-option"
                        key={mode}
                        value={mode}
                        data-interaction-mode={mode}
                        onSelect={() => onModeChange(mode)}
                      >
                        <Icon className="viewport-mode-icon" size={16} aria-hidden="true" />
                        <span>{MODE_LABELS[mode]}</span>
                        <DropdownMenu.ItemIndicator className="dropdown-item-indicator">
                          <IconCheck size={16} aria-hidden="true" />
                        </DropdownMenu.ItemIndicator>
                      </DropdownMenu.RadioItem>
                    )
                  })}
                </DropdownMenu.RadioGroup>
              </DropdownSurface>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <button
            type="button"
            onClick={show}
            disabled={!enabled}
            aria-label="Open radial mode menu"
            title="Open radial mode menu (Ctrl+Tab where available)"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-keyshortcuts="Control+Tab"
          >
            <IconChartDonut size={18} aria-hidden="true" />
          </button>
        </div>
        {interactionMode === 'pathfinding' && (
          <span className="viewport-mode-note">
            {selectedTurtle
              ? `Route · #${selectedTurtle} · Place checkpoints; Enter to confirm.`
              : 'Select a turtle to plan a route.'}
          </span>
        )}
        {interactionMode === 'build' && (
          <span className="viewport-mode-note">Build planning tools</span>
        )}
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
              if (
                event.key === 'Escape' ||
                (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey)
              ) {
                event.preventDefault()
                close()
                return
              }
              const next = wheelKeys[event.key]
              if (next) {
                event.preventDefault()
                event.currentTarget
                  .querySelector<HTMLButtonElement>(`[data-interaction-mode="${next}"]`)
                  ?.focus()
              }
            }}
          >
            <div className="viewport-mode-center" aria-hidden="true">
              <strong>Viewport mode</strong>
              <small>Esc to close</small>
            </div>
            {VIEWPORT_MODES.map((mode, index) => {
              const Icon = modeIcons[mode]
              return (
                <button
                  className="viewport-mode-sector"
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
                  <svg viewBox="0 0 320 320" aria-hidden="true">
                    <path d={wheelSegment} transform={`rotate(${index * 90} 160 160)`} />
                  </svg>
                  <span className="viewport-mode-sector-label">
                    <Icon className="viewport-mode-icon" aria-hidden="true" />
                    {MODE_LABELS[mode]}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </>
  )
}
